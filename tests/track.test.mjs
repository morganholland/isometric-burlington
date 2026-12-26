// The map position lives in the URL hash; analytics must never send it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripHash, initTracking } from '../viewer/track.js';

test('analytics drops the map position from every URL it sends', () => {
  const e = stripHash({ event: '$pageleave', properties: {
    $current_url: 'https://isoburlington.com/#a=1&x=17344&y=11840&z=-6',
    $referrer: 'https://isoburlington.com/#a=0&x=1&y=2&z=3',
    $referring_domain: 'news.ycombinator.com',
    $session_entry_url: 'https://isoburlington.com/?utm_source=qa#a=0&x=17000&y=11000&z=-5',
    $pathname: '/', $set_once: { $initial_current_url: 'https://isoburlington.com/?utm_source=x#a=2&x=9&y=9&z=1' },
  } });
  assert.equal(e.properties.$current_url, 'https://isoburlington.com/');
  assert.equal(e.properties.$referrer, 'https://isoburlington.com/');
  assert.equal(e.properties.$set_once.$initial_current_url, 'https://isoburlington.com/?utm_source=x');
  assert.equal(e.properties.$session_entry_url, 'https://isoburlington.com/?utm_source=qa');
  assert.equal(e.properties.$pathname, '/');
  assert.doesNotMatch(JSON.stringify(e), /#a=/);
  assert.equal(stripHash(null), null, 'a dropped event stays dropped');
});

test('a correction keeps the link to the spot someone chose to send, and nothing else', () => {
  const e = stripHash({ event: 'correction_sent', properties: {
    note: 'wrong', link: 'https://isoburlington.com/#a=1&x=5&y=6&z=0',
    $current_url: 'https://isoburlington.com/#a=1&x=5&y=6&z=0',
  } });
  assert.equal(e.properties.link, 'https://isoburlington.com/#a=1&x=5&y=6&z=0');
  assert.equal(e.properties.$current_url, 'https://isoburlington.com/');
  const other = stripHash({ event: 'view_shared', properties: { link: 'https://isoburlington.com/#a=1&x=5&y=6&z=0' } });
  assert.equal(other.properties.link, 'https://isoburlington.com/', 'only a correction carries a position');
});

test('analytics only switches on for the live domain', () => {
  assert.equal(initTracking('localhost'), false);
  assert.equal(initTracking('isometric-burlington-git-x.vercel.app'), false);
});

test('the visit counter waits until it is let go, then sends what happened meanwhile with its own time', async () => {
  const scripts = [];
  globalThis.document = {
    createElement: () => ({}),
    getElementsByTagName: () => [{ parentNode: { insertBefore: el => scripts.push(el) } }],
  };
  globalThis.window = globalThis;
  delete globalThis.posthog;
  const { track } = await import('../viewer/track.js');
  let go; const when = new Promise(r => { go = r; });
  assert.equal(initTracking('isoburlington.com', when), true);
  const before = Date.now();
  track('about_opened', { from: 'button' });
  assert.equal(scripts.length, 0, 'the client is not fetched yet');
  go(); await when; await Promise.resolve();
  assert.equal(scripts.length, 1, 'the client is fetched once the page lets it');
  assert.match(scripts[0].src, /posthog\.com\/static\/array\.js$/);
  const [, opts] = globalThis.posthog._i[0];
  assert.equal(opts.disable_surveys, true);
  assert.equal(opts.before_send, stripHash);
  const sent = globalThis.posthog.filter(c => c[0] === 'capture');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].slice(1, 3), ['about_opened', { from: 'button' }]);
  assert.ok(sent[0][3].timestamp instanceof Date && sent[0][3].timestamp.getTime() >= before - 1 && sent[0][3].timestamp.getTime() <= Date.now());
  track('tip_clicked', { placement: 'about' });
  assert.equal(globalThis.posthog.filter(c => c[0] === 'capture').length, 2, 'later events go straight through');
});
