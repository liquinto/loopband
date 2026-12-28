import assert from "node:assert/strict";
import { test } from "node:test";
import { Counter, efcMessage, parseEfc, parseFtms, Treadmill } from "../docs/js/treadmill.js";

const hex = s => Uint8Array.from(s.replaceAll(" ", "").match(/../g) ?? [], b => parseInt(b, 16));
const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check) { for (let i = 0; !check(); i++) { assert.ok(i < 500, "took too long"); await wait(10); } }

test("reads standard fitness machines", () => {
  assert.deepEqual(parseFtms(hex("0400 c201 d20400")), [4.5, 1234, null]);
  assert.deepEqual(parseFtms(hex("0604 5e01 4001 100000 3c00")), [3.5, 16, null]);
  assert.deepEqual(parseFtms(hex("0500640000")), [null, 100, null]);
  assert.throws(() => parseFtms(hex("040010")));
});

test("reads the CITYSPORTS format and refuses damaged messages", () => {
  assert.deepEqual(parseEfc(hex("1a0109780a00001e000200007c")), [3, null, null]);
  assert.deepEqual(parseEfc(hex("1a020c007900bb003d010600000000ec")), [null, 187, 121]);
  for (const bad of ["", "1a", "1a0109780a00001e000200007d", "1a0109780a"]) assert.throws(() => parseEfc(hex(bad)));
});

test("commands are the documented ones", () => {
  assert.deepEqual(efcMessage([3, 1, 1]), hex("a1030101a2"));
  assert.deepEqual(efcMessage([3, 1, 5]), hex("a1030105a6"));
});

test("counting starts at zero and survives drops, restarts and a reload", () => {
  let c = new Counter();
  c.add(4, 700, 0);
  assert.equal(c.km, 0);
  c.add(4, 710, 9);
  c.add(4, 1010, 279);  // gone for 4.5 minutes
  near(c.km, 0.31);
  c = new Counter(JSON.parse(JSON.stringify(c)));  // the page was closed and opened again
  c.add(4, 1110, 400);
  near(c.km, 0.41);
  c.add(4, 5, 410);     // belt restarted
  near(c.km, 0.415);
  c.add(4, 90000, 411); // glitch
  near(c.km, 0.415);
});

test("uses the speed when distance is missing or stuck, but not on an empty belt", () => {
  for (const metres of [null, 0]) {
    const c = new Counter();
    for (let t = 0; t <= 900; t++) c.add(4, metres, t);
    near(c.km, 1, 0.01);
    near(c.seconds, 900);
  }
  const c = new Counter();
  for (let t = 0; t < 600; t++) { c.add(3, null, t); c.add(null, 0, t, 0); }
  assert.deepEqual([c.km, c.seconds], [0, 0]);
  c.add(null, 10, 600, 9);
  assert.deepEqual([c.km, c.seconds], [0.01, 9]);
});

/** A CITYSPORTS treadmill for navigator.bluetooth. */
export function fakeWp9() {
  const s = { written: [], connects: 0, asked: null, speed: 0, state: 0 };
  const data = new EventTarget(), device = new EventTarget();
  data.startNotifications = async () => {};
  const missing = () => { throw Object.assign(new Error("none"), { name: "NotFoundError" }); };
  const control = { writeValueWithResponse: async d => {
    const body = [...d.slice(1, -1)];
    s.written.push(body.join());
    if (body[0] === 3) { s.state = body[2] === 1 ? 2 : 0; s.speed = body[2] === 1 ? 10 : 0; }
    if (body[0] === 1) s.speed = body[3];
    s.say();
  } };
  const service = { getCharacteristic: async id => id.endsWith("1102") ? data : id.endsWith("1101") ? control : missing() };
  s.send = bytes => { data.value = new DataView(bytes.buffer); data.dispatchEvent(new Event("characteristicvaluechanged")); };
  const message = body => { const d = [0x1a, ...body]; return Uint8Array.from([...d, d.reduce((a, b) => a ^ b, 0)]); };
  s.say = () => s.send(message([1, 9, 120, 10, 0, 0, s.speed, 0, s.state, 0, 0]));
  s.walk = (metres, seconds) => s.send(message([2, 12, seconds >> 8, seconds & 255, metres >> 8, metres & 255, 0, 0, 0, 0, 0, 0, 0, 0]));
  s.drop = () => { device.gatt.connected = false; device.dispatchEvent(new Event("gattserverdisconnected")); };
  Object.assign(device, { name: "CITYSPORTS-Linker", gatt: { connected: false, async connect() { s.connects++; this.connected = true; return this; },
    disconnect() { if (this.connected) s.drop(); }, async getPrimaryService(id) { return id.startsWith("ffeeddcc") ? service : missing(); } } });
  s.device = device;
  s.bluetooth = { requestDevice: async o => { s.asked = o; return device; } };
  return s;
}

test("connects, counts, reconnects by itself and lets go", async () => {
  const wp9 = fakeWp9(), t = new Treadmill();
  Object.defineProperty(globalThis, "navigator", { value: { bluetooth: wp9.bluetooth }, configurable: true });
  t.begin();
  await t.choose();
  await until(() => t.status === "connected");
  wp9.say();
  wp9.walk(100, 60);
  wp9.walk(110, 68);
  near(t.reading().km, 0.01);
  assert.equal(t.reading().seconds, 8);
  wp9.drop();
  await until(() => wp9.connects === 2 && t.status === "connected");
  wp9.walk(120, 76);
  near(t.reading().km, 0.02);
  t.end();
  await wait(50);
  assert.equal(wp9.device.gatt.connected, false);
  assert.equal(wp9.connects, 2);
});

test("the buttons move the belt in small steps, and stop always wins", async () => {
  const wp9 = fakeWp9(), t = new Treadmill();
  Object.defineProperty(globalThis, "navigator", { value: { bluetooth: wp9.bluetooth }, configurable: true });
  t.begin();
  await t.choose();
  await until(() => t.status === "connected");
  wp9.say();
  await assert.rejects(t.press("speed", 3), /Start the belt/);
  await t.press("start");
  await t.press("speed", 1.3);
  await until(() => wp9.speed === 13);
  assert.deepEqual(wp9.written, ["3,1,1", "1,2,1,11", "1,2,1,12", "1,2,1,13"]);
  await wait(320);
  await t.press("speed", 5);
  await wait(400);
  await t.press("stop");
  const count = wp9.written.length;
  await wait(700);
  assert.equal(wp9.written.length, count);  // no speed step after the stop
  assert.equal(wp9.written.at(-1), "3,1,5");
  t.end();
});
