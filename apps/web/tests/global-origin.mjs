// Set the production global origin before any application module is evaluated.
// The Node test runner isolates each file in its own process.
Object.defineProperty(globalThis,'location',{configurable:true,value:new URL('https://tuyanlab.com/')});
