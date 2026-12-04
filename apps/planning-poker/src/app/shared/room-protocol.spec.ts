import { describe, expect, it } from "vitest";
import { parseClientMessage, parseServerMessage } from "./room-protocol";

const json = (v: unknown) => JSON.stringify(v);

describe("parseClientMessage", () => {
  it("PROTO-PARSE-01: invalid JSON", () => {
    expect(parseClientMessage("not json")).toBeNull();
  });

  it("PROTO-PARSE-02: JSON that is not an object", () => {
    for (const raw of ["null", "42", '"hello"', "true"]) expect(parseClientMessage(raw)).toBeNull();
  });

  it("PROTO-PARSE-03: arrays", () => {
    expect(parseClientMessage('[{"type":"hello","clientId":1}]')).toBeNull();
  });

  it("PROTO-PARSE-04: hello", () => {
    expect(parseClientMessage('{"type":"hello","clientId":42}')).toEqual({
      type: "hello",
      clientId: 42,
    });
  });

  it("PROTO-PARSE-05: hello without a numeric clientId", () => {
    expect(parseClientMessage(json({ type: "hello", clientId: "42" }))).toBeNull();
    expect(parseClientMessage(json({ type: "hello" }))).toBeNull();
    expect(parseClientMessage(json({ type: "hello", clientId: null }))).toBeNull();
  });

  it("PROTO-PARSE-06: hello with a clientId that parses to Infinity", () => {
    expect(parseClientMessage('{"type":"hello","clientId":1e400}')).toBeNull();
  });

  // PIN: awareness ids are uint32, but fractional / negative clientIds are accepted
  it("PROTO-PARSE-08: fractional and negative clientIds are accepted", () => {
    expect(parseClientMessage(json({ type: "hello", clientId: 1.5 }))).toEqual({
      type: "hello",
      clientId: 1.5,
    });
    expect(parseClientMessage(json({ type: "hello", clientId: -1 }))).toEqual({
      type: "hello",
      clientId: -1,
    });
  });

  it("PROTO-PARSE-09: close", () => {
    expect(parseClientMessage(json({ type: "close", kind: "triage", round: "r1" }))).toEqual({
      type: "close",
      kind: "triage",
      round: "r1",
    });
    expect(parseClientMessage(json({ type: "close", kind: 3, round: "r1" }))).toBeNull();
    // A close for no particular round (an older client) is refused: it could close a later one
    expect(parseClientMessage(json({ type: "close", kind: "triage" }))).toBeNull();
    expect(parseClientMessage(json({ type: "close", kind: "triage", round: 1 }))).toBeNull();
  });

  it("PROTO-PARSE-10: the removed check and mode requests are refused", () => {
    expect(parseClientMessage(json({ type: "check", action: "start", round: 3 }))).toBeNull();
    expect(parseClientMessage(json({ type: "mode", mode: "points", round: 0 }))).toBeNull();
  });

  it("PROTO-PARSE-14: unknown or missing type", () => {
    expect(parseClientMessage(json({ type: "time", now: 1, round: 0 }))).toBeNull();
    expect(parseClientMessage(json({ round: 0 }))).toBeNull();
  });

  it("PROTO-PARSE-15: extra keys are dropped", () => {
    const msg = parseClientMessage(
      '{"type":"close","kind":"x","round":"","evil":true,"__proto__":{}}',
    );
    expect(msg).toEqual({ type: "close", kind: "x", round: "" });
    expect(Object.keys(msg ?? {})).toEqual(["type", "kind", "round"]);
  });
});

describe("parseServerMessage", () => {
  it("PROTO-SRV-01: time", () => {
    expect(parseServerMessage(json({ type: "time", now: 5 }))).toEqual({ type: "time", now: 5 });
    expect(parseServerMessage(json({ type: "time", now: "5" }))).toBeNull();
    expect(parseServerMessage("nope")).toBeNull();
  });
});
