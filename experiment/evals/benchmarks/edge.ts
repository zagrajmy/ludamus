import { once } from "node:events";
import { createServer, request } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { pipeline } from "node:stream";
import { createGzip } from "node:zlib";

import { Predicate } from "effect";

const compressible =
  /^(?:text\/|application\/(?:javascript|json|manifest\+json|xml)|image\/svg\+xml)/u;

const hopByHop = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const withoutHopByHop = (headers: IncomingMessage["headers"]) =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => !hopByHop.has(name))
  );

const acceptsGzip = (incoming: IncomingMessage) =>
  JSON.stringify(incoming.headers["accept-encoding"] ?? "").includes("gzip");

const shouldCompress = (incoming: IncomingMessage, upstream: IncomingMessage) =>
  acceptsGzip(incoming) &&
  upstream.headers["content-encoding"] === undefined &&
  compressible.test(upstream.headers["content-type"] ?? "") &&
  upstream.statusCode !== 204 &&
  upstream.statusCode !== 304 &&
  incoming.method !== "HEAD";

const relay = (
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  upstream: IncomingMessage
) => {
  const headers = withoutHopByHop(upstream.headers);
  const status = upstream.statusCode ?? 502;

  if (!shouldCompress(incoming, upstream)) {
    outgoing.writeHead(status, headers);
    pipeline(upstream, outgoing, () => {
      outgoing.end();
    });

    return;
  }

  const { "content-length": _length, ...rest } = headers;

  outgoing.writeHead(status, {
    ...rest,
    "content-encoding": "gzip",
    vary: "Accept-Encoding",
  });

  pipeline(upstream, createGzip({ level: 6 }), outgoing, () => {
    outgoing.end();
  });
};

const forward = (incoming: IncomingMessage, outgoing: ServerResponse) => {
  const target = new URL(incoming.url ?? "/", "http://localhost");

  const { "accept-encoding": _encoding, ...headers } = withoutHopByHop(
    incoming.headers
  );

  const upstream = request(
    {
      headers,
      host: "127.0.0.1",
      method: incoming.method,
      path: `${target.pathname}${target.search}`,
      port: target.port === "" ? 80 : Number(target.port),
    },
    (response) => {
      relay(incoming, outgoing, response);
    }
  );

  upstream.on("error", () => {
    outgoing.writeHead(502).end();
  });

  pipeline(incoming, upstream, () => {
    upstream.end();
  });
};

export type Edge = Readonly<{
  close: () => Promise<void>;
  compression: "gzip level 6";
  server: string;
}>;

const closing = async (server: Server) => {
  server.closeAllConnections();
  server.close();
  await once(server, "close");
};

export const startEdge = async (): Promise<Edge> => {
  const server = createServer(forward);

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();

  if (address === null || Predicate.isString(address)) {
    throw new Error("the edge proxy is not listening on a TCP port");
  }

  const { port } = address;

  return {
    close: async () => {
      await closing(server);
    },
    compression: "gzip level 6",
    server: `http://127.0.0.1:${port}`,
  };
};
