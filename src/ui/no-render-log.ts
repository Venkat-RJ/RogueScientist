/**
 * Keeps React from recording its renders. Loaded for what it does, before anything that loads React.
 *
 * React's development build, which Bun loads unless NODE_ENV says "production", records every render of every
 * component as a performance measurement (performance.measure), with the properties that changed attached to it,
 * for the developer tools of a browser. Nothing in a terminal reads them, React never removes them, and Bun keeps
 * each one for as long as the program runs. While a reply streams, the text of the reply so far is attached again at
 * every token: on 2026-12-08, with four agents at work, they filled 125 GB in two hours and the system ended Rogue Scientist.
 *
 * Two things are done about it, each enough alone. React decides once, as it loads, whether to record them, by
 * looking for console.timeStamp: Rogue Scientist writes nothing with it, so it is taken away, and React then does none of the
 * work. And performance.measure itself keeps nothing any more, for whatever is loaded in another order or by
 * another part: Rogue Scientist measures nothing with it either.
 */
;(console as { timeStamp?: unknown }).timeStamp = undefined
;(performance as { measure: unknown }).measure = () => undefined

/** How many measurements the program holds now. With React kept quiet it stays at what the program made itself: none. */
export const renderLogSize = () => performance.getEntriesByType("measure").length
