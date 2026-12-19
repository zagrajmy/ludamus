import { forgetOutboxes } from "./parley/outbox-store";

// Loaded only on pages Django serves to no one signed in, so no unsent
// message stays behind: a logout leaves none for whoever uses this browser
// next.
forgetOutboxes(null);
