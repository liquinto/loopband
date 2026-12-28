// Reads speed and distance from the treadmill over Bluetooth, straight from this device.
//
// It understands two formats: FTMS, the standard for fitness machines, and EFC,
// which CITYSPORTS treadmills with the EQiSports app use. The EFC format is
// described at https://github.com/DaanVervacke/citysports-efc-ble.
//
// The belt moves only when the walker presses a button: nothing here starts it
// or changes its speed by itself.

const FTMS = "00001826-0000-1000-8000-00805f9b34fb", FTMS_DATA = "00002acd-0000-1000-8000-00805f9b34fb";
const EFC = "ffeeddcc-bbaa-9988-7766-554433221100", EFC_DATA = "ffeeddcc-bbaa-9988-7766-554433221102";
const EFC_CONTROL = "ffeeddcc-bbaa-9988-7766-554433221101";
const EFC_START = [3, 1, 1], EFC_STOP = [3, 1, 5];
const KM_PER_MILE = 1.609344;
const SPEED_STEP = 300;  // ms between speed steps of 0.1, like the maker's own app
const WRITE_GAP = 150;   // ms the treadmill needs between two commands
const MAX_KMH = 25;      // faster than this is a glitch, not a walk

const wait = ms => new Promise(r => setTimeout(r, ms));
const xor = bytes => bytes.reduce((a, b) => a ^ b, 0);

/** [speed in km/h, total metres, null] from one message. What it lacks is null. */
export function parseFtms(d) {
  const flags = d[0] | d[1] << 8;
  let at = 2, speed = null, metres = null;
  const take = size => {
    if (at + size > d.length) throw new Error("message too short");
    let value = 0;
    for (let i = 0; i < size; i++) value += d[at + i] * 256 ** i;
    at += size;
    return value;
  };
  if (!(flags & 1)) speed = take(2) / 100;  // bit 0 set means: the speed comes in another message
  if (flags & 2) take(2);                   // average speed
  if (flags & 4) metres = take(3);
  return [speed, metres, null];
}

/** [speed in km/h, metres, seconds walked] from one message. What it lacks is null.
 *  Speed comes in one kind of message, distance and time in another. */
export function parseEfc(d) {
  if (d.length < 4 || d[0] !== 0x1a || d.length !== d[2] + 4 || xor([...d.slice(0, -1)]) !== d.at(-1)) throw new Error("not an EFC message");
  const body = d.slice(3, -1);
  if (d[1] === 1 && body.length === 9) return [body[4] / 10 * (body[6] & 0x80 ? KM_PER_MILE : 1), null, null];
  if (d[1] === 2 && body.length === 12) return [null, body[2] << 8 | body[3], body[0] << 8 | body[1]];
  return [null, null, null];
}

/** A command for the treadmill: body is the kind, the length and the values. */
export function efcMessage(body) {
  const data = [0xa1, ...body];
  return new Uint8Array([...data, xor(data)]);
}

/** What an EFC treadmill last said about itself. Speeds are in its own 0.1 steps. */
class Belt {
  constructor(d) {
    const body = d.slice(3, -1);
    [this.highest, this.lowest] = body;
    this.speed = body[4];
    this.unit = body[6] & 0x80 ? KM_PER_MILE : 1;
    this.state = { 0: "ready", 1: "starting", 2: "running", 3: "stopping", 4: "paused", 5: "stopping", 6: "ready" }[body[6] & 0x1f] ?? "fault";
  }
  kmh(raw) { return raw / 10 * this.unit; }
  raw(kmh) { return Math.min(this.highest, Math.max(this.lowest, Math.round(kmh * 10 / this.unit))); }
}

/** Adds up distance and moving time, whatever the treadmill does.
 *
 *  Handles a dropped connection or a locked phone (the missed distance is caught up) and a
 *  belt that restarts from zero. Without usable distances it counts from the speed. A
 *  treadmill that sends the time walked counts only while someone is on the belt, so then
 *  its own numbers are always used. Its fields are plain values, so it can be saved. */
export class Counter {
  constructor(saved = {}) {
    Object.assign(this, { startKm: 0, seconds: 0, metres: 0, bySpeed: 0, speed: 0,
      lastMetres: null, lastDistanceAt: null, lastSpeedAt: null, lastWalked: null }, saved);
  }
  get km() {  // some treadmills send a distance that always stays zero
    return this.startKm + (this.lastWalked === null && this.metres === 0 && this.bySpeed > 100 ? this.bySpeed : this.metres) / 1000;
  }
  /** now is in seconds. */
  add(speed, metres, now, walked = null) {
    if (speed !== null && speed <= MAX_KMH) {
      const gap = this.lastSpeedAt === null ? 0 : Math.max(0, Math.min(now - this.lastSpeedAt, 5));
      if (this.speed > 0) {
        this.bySpeed += this.speed / 3.6 * gap;
        if (this.lastWalked === null) this.seconds += gap;
      }
      this.speed = speed;
      this.lastSpeedAt = now;
    }
    if (metres !== null) {
      if (this.lastMetres !== null) {
        const possible = (now - this.lastDistanceAt) * MAX_KMH / 3.6 + 20;
        const step = metres >= this.lastMetres ? metres - this.lastMetres : metres;
        if (step <= possible) this.metres += step;
      }
      this.lastMetres = metres;
      this.lastDistanceAt = now;
    }
    if (walked !== null) {
      if (this.lastWalked !== null) this.seconds += walked >= this.lastWalked ? walked - this.lastWalked : walked;
      this.lastWalked = walked;
    }
  }
}

export const hasBluetooth = () => Boolean(globalThis.navigator?.bluetooth?.requestDevice);

export class Treadmill {
  constructor() {
    this.status = "choose";  // choose, searching, connected, unsupported
    this.device = this.control = this.belt = this.target = null;
    this.wanted = false;
    this.ramp = 0;       // goes up to cancel a speed change that is under way
    this.wroteAt = 0;
    this.writes = Promise.resolve();
    this.heard = d => this.onData(new Uint8Array(d.target.value.buffer, d.target.value.byteOffset, d.target.value.byteLength));
    this.gone = () => this.lost();
  }

  /** Count on from a saved walk, or from zero. */
  begin(saved) {
    this.counter = new Counter(saved);
    this.wanted = true;
  }

  /** Ask which treadmill to use. Browsers only allow this right after a press on a button. */
  async choose() {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FTMS] }, { services: [EFC] }, { namePrefix: "CITYSPORTS" }], optionalServices: [FTMS, EFC] });
    this.device?.removeEventListener("gattserverdisconnected", this.gone);
    this.device = device;
    device.addEventListener("gattserverdisconnected", this.gone);
    this.connect();
  }

  /** Keep trying until it works or the walk ends. */
  async connect() {
    this.status = "searching";
    if (this.connecting) return;  // the loop below is still running and goes on
    this.connecting = true;
    while (this.wanted && this.status === "searching") {
      try { await this.open(); }
      catch (e) { console.warn("Treadmill:", e.message); this.device.gatt.disconnect(); await wait(3000); }
    }
    this.connecting = false;
    if (!this.wanted) { this.status = "choose"; this.device.gatt.disconnect(); }
    // It may have dropped away between the last answer and here.
    else if (this.status === "connected" && !this.device.gatt.connected) this.lost();
  }

  async open() {
    const server = await this.device.gatt.connect();
    const find = async (service, id) => { try { return await (await server.getPrimaryService(service)).getCharacteristic(id); } catch (e) { if (e.name === "NotFoundError") return null; throw e; } };
    let data = await find(EFC, EFC_DATA);
    this.parse = data ? parseEfc : parseFtms;
    this.control = data && await find(EFC, EFC_CONTROL);
    data ??= await find(FTMS, FTMS_DATA);
    if (!data) { this.status = "unsupported"; server.disconnect(); return; }
    this.belt = null;
    data.addEventListener("characteristicvaluechanged", this.heard);
    await data.startNotifications();
    this.status = "connected";
  }

  lost() {
    this.stopRamp();
    this.control = this.belt = null;
    if (this.wanted && this.status === "connected") this.connect();
  }

  end() {
    this.wanted = false;
    this.stopRamp();
    this.control = this.belt = null;
    this.status = "choose";
    if (!this.connecting) this.device?.gatt.disconnect();
  }

  onData(d) {
    let read;
    try { read = this.parse(d); } catch { return; }
    if (!this.wanted) return;
    if (this.parse === parseEfc && d[1] === 1) this.belt = new Belt(d);
    const [speed, metres, walked] = read;
    this.counter.add(speed, metres, Date.now() / 1000, walked);
  }

  reading() {
    const c = this.counter, connected = this.status === "connected", b = this.belt;
    return { status: this.status, name: this.device?.name || "the treadmill", speed: connected ? c.speed : 0, km: c.km, seconds: c.seconds,
      belt: connected && b && this.control ? { state: b.state, lowest: b.kmh(b.lowest), highest: b.kmh(b.highest), target: this.target === null ? null : b.kmh(this.target) } : null };
  }

  // ---------- buttons ----------

  async press(what, kmh) {
    if (!this.control || !this.belt) throw new Error("The treadmill isn't connected. Use its own buttons.");
    this.stopRamp();  // first, so that no speed step can follow a stop
    if (what === "stop") return this.write(EFC_STOP);
    if (what === "start") {
      if (!["ready", "paused"].includes(this.belt.state)) throw new Error("The treadmill can't start now. Check its display.");
      return this.write(EFC_START);
    }
    if (this.belt.state !== "running") throw new Error("Start the belt before you change the speed.");
    this.changeSpeed(this.belt.raw(kmh));
  }

  stopRamp() { this.ramp++; this.target = null; }

  /** Move to the new speed in steps of 0.1, never in one jump. */
  async changeSpeed(target) {
    const mine = this.ramp, going = () => mine === this.ramp && this.belt?.state === "running";
    this.target = target;
    let speed = this.belt.speed;
    try {
      while (speed !== target && going()) {
        speed += target > speed ? 1 : -1;
        await this.write([1, 2, 1, speed], going);
        await wait(SPEED_STEP);
      }
    } catch (e) { console.warn("Treadmill:", e.message); }
    if (mine === this.ramp) this.target = null;
  }

  /** One command at a time. still: checked just before sending, so a stop can't be followed by an older step. */
  write(body, still = () => true) {
    const send = async () => {
      await wait(Math.max(0, this.wroteAt + WRITE_GAP - Date.now()));
      if (!still()) return;
      const c = this.control;
      if (!c) throw new Error("The treadmill isn't connected. Use its own buttons.");
      const data = efcMessage(body);
      try {
        await Promise.race([c.writeValueWithResponse ? c.writeValueWithResponse(data) : c.writeValue(data),
          wait(6000).then(() => { throw new Error("no answer"); })]);
      } catch { throw new Error("The treadmill didn't get that. Use its own buttons or the safety key."); }
      finally { this.wroteAt = Date.now(); }
    };
    const job = this.writes.then(send);
    this.writes = job.catch(() => {});
    return job;
  }
}
