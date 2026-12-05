import type { Plugin } from "vite";

const VIEW_IDENTITY_PLUGIN = "foldkit:view-identity";

const scopeTransform = (
  plugin: Plugin,
  isExcluded: (id: string) => boolean
): Plugin => {
  const { transform } = plugin;

  if (transform === undefined) {
    throw new Error(
      `${VIEW_IDENTITY_PLUGIN} no longer has a transform hook; revisit vite/view-identity-scope.ts.`
    );
  }

  const handler = "handler" in transform ? transform.handler : transform;

  return {
    ...plugin,
    async transform(code, id, options) {
      return isExcluded(id)
        ? null
        : await handler.call(this, code, id, options);
    },
  };
};

export const withoutViewIdentityFor = (
  plugins: readonly Plugin[],
  isExcluded: (id: string) => boolean
): Plugin[] => {
  if (!plugins.some((plugin) => plugin.name === VIEW_IDENTITY_PLUGIN)) {
    throw new Error(
      `The Foldkit plugin no longer registers ${VIEW_IDENTITY_PLUGIN}; revisit vite/view-identity-scope.ts.`
    );
  }

  return plugins.map((plugin) =>
    plugin.name === VIEW_IDENTITY_PLUGIN
      ? scopeTransform(plugin, isExcluded)
      : plugin
  );
};
