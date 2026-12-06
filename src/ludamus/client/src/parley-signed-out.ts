import { forgetOutboxes } from "./parley/outbox-store";

// A page without the chat has no one signed in to it, so no unsent message
// stays behind: a logout leaves none for whoever uses this browser next.
forgetOutboxes(null);
