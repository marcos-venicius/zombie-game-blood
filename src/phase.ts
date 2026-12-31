/** Every third phase is at night. Only looks and sounds different; the rules don't know about it. */
export const isNight = (phase: number) => phase % 3 === 0;
