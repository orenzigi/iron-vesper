// A steady clock. Browsers slow down timers in tabs that are not in front, but not timers in workers.
onmessage = e => { setInterval(() => postMessage(0), e.data as number); };
