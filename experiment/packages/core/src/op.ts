import { defineContract } from "@zagrajmy/capability/contract";
import type { Annotations } from "@zagrajmy/capability/contract";
import { implement } from "@zagrajmy/capability/implement";
import { Array as Arr, DateTime, Effect, Predicate, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import type { Event } from "./event.js";
import { requirePanelEvent } from "./panel/access.js";
import { formError } from "./panel/form-error.js";
import type { FormError, FormErrorVars } from "./panel/form-error.js";
import { FormInvalid } from "./panel/form-invalid.js";
import { PanelAccessDenied } from "./panel/panel-access-denied.js";
import { NotFound } from "./ports/not-found.js";
import { InvalidStoreInput, StoreError } from "./ports/store-error.js";

type Vars = typeof FormErrorVars.Type;

export type Field = Readonly<{ help?: string; label?: string }> &
  (
    | Readonly<{
        kind: "text";
        max: number;
        placeholder?: string;
        required?: string;
        tooLong?: string;
      }>
    | Readonly<{ kind: "textarea"; rows: number }>
    | Readonly<{ kind: "integer"; min: number; tooSmall: string }>
    | {
        [
          K in "checkbox" | "checkboxes" | "choice" | "optionalId" | "select"
        ]: Readonly<{
          kind: K;
        }>;
      }["checkbox" | "checkboxes" | "choice" | "optionalId" | "select"]
  );

const wire = {
  checkbox: Schema.Boolean,
  checkboxes: Schema.Array(Schema.Int),
  choice: Schema.Int,
  integer: Schema.String,
  optionalId: Schema.NullOr(Schema.Int),
  select: Schema.String,
  text: Schema.String,
  textarea: Schema.String,
} satisfies Record<Field["kind"], Schema.Top>;

type Value = Readonly<{
  checkbox: boolean;
  checkboxes: readonly number[];
  choice: number;
  integer: number | null;
  optionalId: number | null;
  select: string;
  text: string;
  textarea: string;
}>;

export type Fields = Readonly<Record<string, Field>>;

export type Input<F extends Fields> = {
  readonly [K in keyof F]: Value[F[K]["kind"]];
};

type WireInput<F extends Fields> = Readonly<{ eventSlug: string }> & {
  readonly [K in keyof F]: (typeof wire)[F[K]["kind"]]["Type"];
};

export type Message = Readonly<{ msgid: string; vars: Vars }>;

export type Outcome =
  | Readonly<{ _tag: "done"; message: Message; to: string }>
  | Readonly<{ _tag: "invalid"; errors: readonly FormError[] }>
  | Readonly<{ _tag: "refused"; reason: Message }>
  | Readonly<{ _tag: "notFound"; what: Message }>;

export const done = (to: string, msgid: string, vars: Vars = {}) =>
  Effect.succeed<Outcome>({ _tag: "done", message: { msgid, vars }, to });

export const invalid = (field: string, msgid: string, vars?: Vars) =>
  Effect.succeed<Outcome>({
    _tag: "invalid",
    errors: [formError(field, msgid, vars)],
  });

export const refused = (msgid: string, vars: Vars = {}) =>
  Effect.succeed<Outcome>({ _tag: "refused", reason: { msgid, vars } });

export const notFound = (msgid: string) =>
  Effect.succeed<Outcome>({ _tag: "notFound", what: { msgid, vars: {} } });

export const errorsOf = (
  outcome: Extract<Outcome, Readonly<{ _tag: "invalid" | "refused" }>>
) =>
  outcome._tag === "invalid"
    ? outcome.errors
    : [formError("", outcome.reason.msgid, outcome.reason.vars)];

export type Context = Readonly<{ event: Event }>;

export const INVALID_CHOICE =
  "Select a valid choice. %(value)s is not one of the available choices.";

const TOO_LONG =
  "Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).";

type Parsed = Readonly<{ error: FormError }> | Readonly<{ value: unknown }>;

const fail = (name: string, msgid: string, vars?: Vars): Parsed => ({
  error: formError(name, msgid, vars),
});

const idOf = (name: string, raw: string): Parsed =>
  /^\d+$/u.test(raw)
    ? { value: Number(raw) }
    : fail(name, INVALID_CHOICE, { value: raw });

const parseText = (
  name: string,
  field: Extract<Field, Readonly<{ kind: "text" }>>,
  value: string
): Parsed => {
  if (value === "" && field.required !== undefined) {
    return fail(name, field.required);
  }

  return value.length > field.max
    ? fail(name, field.tooLong ?? TOO_LONG, {
        limit_value: field.max,
        show_value: value.length,
      })
    : { value };
};

const parseField = (name: string, field: Field, form: FormData): Parsed => {
  const got = form.get(name);
  const raw = Predicate.isString(got) ? got.trim() : "";

  switch (field.kind) {
    case "text": {
      return parseText(name, field, raw);
    }

    case "textarea":
    case "select": {
      return { value: raw };
    }

    case "integer": {
      if (raw !== "" && !/^[+-]?\d+$/u.test(raw)) {
        return fail(name, "Enter a whole number.");
      }

      return raw !== "" && Number(raw) < field.min
        ? fail(name, field.tooSmall)
        : { value: raw === "" ? null : Number(raw) };
    }

    case "checkbox": {
      return { value: form.has(name) };
    }

    case "checkboxes": {
      const picked = form.getAll(name).map(String);
      const bad = picked.find((one) => !/^\d+$/u.test(one));

      return bad === undefined
        ? { value: [...new Set(picked.map(Number))] }
        : fail(name, INVALID_CHOICE, { value: bad });
    }

    case "choice": {
      return raw === ""
        ? fail(name, "This field is required.")
        : idOf(name, raw);
    }

    case "optionalId": {
      return raw === "" ? { value: null } : idOf(name, raw);
    }

    default: {
      return field satisfies never;
    }
  }
};

const encode = (
  values: Readonly<
    Record<string, string | number | boolean | null | readonly number[]>
  >
): FormData => {
  const form = new FormData();

  for (const [name, value] of Object.entries(values)) {
    for (const one of Array.isArray(value) ? value : [value]) {
      if (one !== null && one !== false) {
        form.append(name, one === true ? "on" : String(one));
      }
    }
  }

  return form;
};

export { encode as valuesOf };

export const operation = <const Name extends string, const F extends Fields>(
  spec: Readonly<{
    annotations?: Partial<Annotations>;
    description: string;
    fields: F;
    name: Name;
    run: (
      input: Input<F>,
      context: Context
    ) => Effect.Effect<Outcome, Readonly<{ _tag: string }>, SqlClient>;
  }>
) => {
  const execute = Effect.fn(`Operation.${spec.name}`)(function* execute(
    eventSlug: string,
    form: FormData
  ) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: eventSlug,
    });

    const parsed = Object.entries(spec.fields).map(
      ([name, field]) => [name, parseField(name, field, form)] as const
    );

    const errors = parsed.flatMap(([, one]) =>
      "error" in one ? [one.error] : []
    );

    if (errors.length > 0) {
      return { _tag: "invalid", errors } satisfies Outcome;
    }

    // SAFETY: parseField gives each field the value type Value[kind] names, which is what Input<F> is.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const input = Object.fromEntries(
      parsed.map(([name, one]) => [name, "value" in one ? one.value : null])
    ) as Input<F>;

    return yield* (yield* SqlClient)
      .withTransaction(spec.run(input, { event }))
      .pipe(
        Effect.mapError(
          (cause) =>
            new StoreError({ operation: spec.name, reason: cause._tag })
        )
      );
  });

  const handle = ({ eventSlug, ...values }: WireInput<F>) =>
    execute(eventSlug, encode(values)).pipe(
      Effect.flatMap(
        (
          outcome
        ): Effect.Effect<
          Readonly<{ location: string; message: string }>,
          FormInvalid | NotFound
        > => {
          switch (outcome._tag) {
            case "done": {
              return Effect.succeed({
                location: outcome.to,
                message: outcome.message.msgid,
              });
            }

            case "notFound": {
              return Effect.fail(
                new NotFound({ entity: outcome.what.msgid, key: "" })
              );
            }

            case "invalid":
            case "refused": {
              return Effect.fail(
                new FormInvalid({ errors: errorsOf(outcome) })
              );
            }

            default: {
              return outcome satisfies never;
            }
          }
        }
      )
    );

  const contract = defineContract(spec.name, {
    annotations: { readOnly: false, ...spec.annotations },
    description: spec.description,
    failure: Schema.Union([
      FormInvalid,
      NotFound,
      PanelAccessDenied,
      StoreError,
      InvalidStoreInput,
    ]),
    input: Schema.Struct({
      eventSlug: Schema.String,
      ...Object.fromEntries(
        Object.entries(spec.fields).map(([name, one]) => [name, wire[one.kind]])
      ),
    }),
    output: Schema.Struct({ location: Schema.String, message: Schema.String }),
  });

  return {
    capability: implement(contract, (decodedInput) =>
      // SAFETY: the contract's input is Struct({ eventSlug, wire[kind] per field }), so a decoded value is a WireInput<F>.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      handle(decodedInput as WireInput<F>)
    ),
    execute,
    fields: spec.fields,
    handle,
  };
};

export type Operation<F extends Fields> = Pick<
  ReturnType<typeof operation<string, F>>,
  "execute" | "fields"
>;

export const sqlNow = DateTime.now.pipe(
  Effect.map((now) =>
    DateTime.formatIso(now).replace("T", " ").replace("Z", "")
  )
);

type Row = Schema.Struct<Record<string, Schema.Top>> & {
  readonly DecodingServices: never;
};

export const columns = (sql: SqlClient, row: Row) =>
  sql.literal(
    Object.keys(row.fields)
      .map(
        (name) =>
          `"${name.replaceAll(/[A-Z]/gu, (c) => `_${c.toLowerCase()}`)}" AS "${name}"`
      )
      .join(", ")
  );

export const decoded =
  <S extends Row>(row: S) =>
  <E, R>(query: Effect.Effect<readonly object[], E, R>) =>
    query.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(row))));

export const inEvent = <S extends Row>(
  row: S,
  table: "space" | "track",
  event: Event,
  key: Readonly<{ id: number }> | Readonly<{ slug: string }>
) =>
  SqlClient.pipe(
    Effect.flatMap(
      (sql) =>
        sql`SELECT ${columns(sql, row)} FROM ${sql(table)} WHERE ${
          "id" in key ? sql`id = ${key.id}` : sql`slug = ${key.slug}`
        } AND event_id = ${event.id}`
    ),
    decoded(row),
    Effect.map(Arr.head)
  );
