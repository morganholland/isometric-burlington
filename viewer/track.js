// Anonymous product analytics (PostHog, project "Isometric Burlington").
// Only the live site reports: localhost, tests and preview deploys stay silent.
// No cookies (localStorage only), no autocapture, no session replay, and never
// what people type into search.
const KEY = 'phc_C8Q757FTA7XJb2cyY2DyeW5sxhniMDep2DuXKUWLBukc'; // public project token, safe in client code
const LIVE_HOSTS = ['isoburlington.com', 'www.isoburlington.com'];

// every event is also kept here so tests (and curious people) can see what would be sent
const log = (globalThis.__isoEvents = []);
let live = false, ready = false;
const early = [];   // what happened before the client was asked for, each with its own time

// `when`: the page can hold the client (about 120 KB, the size of two map tiles) back until the map is in.
// A visit that ends before then is not counted.
export function initTracking(host = location.hostname, when = Promise.resolve()) {
  if (!LIVE_HOSTS.includes(host)) return false;
  // PostHog's standard loader stub: queues calls until array.js arrives
  /* eslint-disable */
  !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
  /* eslint-enable */
  when.then(() => { window.posthog.init(KEY, {
    api_host: 'https://us.i.posthog.com',
    persistence: 'localStorage',
    person_profiles: 'identified_only',
    autocapture: false,
    capture_pageview: true,
    capture_pageleave: true,
    disable_session_recording: true,
    // the URL hash holds the map position (#a=..&x=..&y=..&z=..), which after a search is the
    // place someone looked up: never send it
    disable_surveys: true,   // no surveys are run; without this the client fetches another 54 KB for them
    before_send: stripHash,
  }); ready = true; for (const [ev, pr, at] of early.splice(0)) try { window.posthog.capture(ev, pr, { timestamp: at }); } catch {} });
  live = true;
  return true;
}

// PostHog copies the page URL into several properties ($current_url, $session_entry_url,
// $initial_current_url, ...): cut the hash off any of our own URLs, wherever it sits
const OWN_URL = /^https?:\/\/(www\.)?isoburlington\.com\b/;
function scrub(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (typeof v === 'string') { if (OWN_URL.test(v) && v.includes('#')) obj[k] = v.split('#')[0]; }
    else scrub(v, depth + 1);
  }
}
// A correction is the one event that is about a place, because the person chose to send it: keep its link.
export function stripHash(e) {
  const keep = e && e.event === 'correction_sent' && e.properties ? e.properties.link : undefined;
  scrub(e);
  if (keep !== undefined) e.properties.link = keep;
  return e;
}

export function track(event, props = {}) {
  log.push({ event, props });
  // look posthog up on every call: the loader swaps the stub for the real client once it arrives
  if (live && !ready) early.push([event, props, new Date()]);
  else if (live) try { window.posthog.capture(event, props, { timestamp: new Date() }); } catch {}
}
