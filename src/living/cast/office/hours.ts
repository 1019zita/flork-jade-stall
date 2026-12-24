/** 墙上的钟：几点几分（带小数的点钟）。约饭、喊下班按它来。测试里可以拨。 */
export const wallClock = {
  hour(): number {
    const now = new Date();
    return now.getHours() + now.getMinutes() / 60;
  },
};

/** 现在在这一段钟点里。 */
export const hourIn = ([from, to]: readonly [number, number]): boolean => {
  const h = wallClock.hour();
  return h >= from && h < to;
};
