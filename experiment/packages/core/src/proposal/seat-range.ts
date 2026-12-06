const SEAT_RANGE = /^\s*(?<low>\d+)\s*[-–—−]\s*(?<high>\d+)\s*$/u;

export const seatsAsTyped = (typed: string): string => {
  const groups = SEAT_RANGE.exec(typed)?.groups;

  if (groups === undefined) {
    return typed;
  }

  return String(Math.max(Number(groups.low), Number(groups.high)));
};
