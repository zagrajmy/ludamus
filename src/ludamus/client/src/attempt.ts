/** Runs a step whose failure leaves nothing to do, such as a write to blocked storage. */
export const attempt = (step: () => void) => {
  try {
    step();
    return true;
  } catch {
    return false;
  }
};
