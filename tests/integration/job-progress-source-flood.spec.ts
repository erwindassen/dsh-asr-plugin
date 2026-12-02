import { expect, it } from "vitest";
import { createJobProgressSource } from "../../src/jobs/progress-source.js";

it("emits nothing when the snapshot has not changed", () => {
  const source = createJobProgressSource(() => '{"phase":"recording"}');

  const first = source.read(0);
  expect(first.text).toBe('{"phase":"recording"}');

  // The registry polls continuously. A read at the reported offset must not
  // repeat the stream, or the job output becomes a repeating blob.
  const second = source.read(first.nextOffset);
  expect(second.text).toBe("");
  const third = source.read(second.nextOffset);
  expect(third.text).toBe("");
});

it("delivers each new snapshot exactly once to a reader that keeps its offset", () => {
  let value = '{"phase":"starting"}';
  const source = createJobProgressSource(() => value);

  const first = source.read(0);
  expect(first.text).toBe('{"phase":"starting"}');

  value = '{"phase":"recording"}';
  const second = source.read(first.nextOffset);
  expect(second.text).toBe('{"phase":"recording"}');

  value = '{"phase":"finalizing"}';
  const third = source.read(second.nextOffset);
  expect(third.text).toBe('{"phase":"finalizing"}');

  expect(source.read(third.nextOffset).text).toBe("");
});

it("replays the retained snapshot once to a reader that fell behind", () => {
  let value = "one";
  const source = createJobProgressSource(() => value);
  source.read(0);
  value = "two";
  source.read(3);

  // A reader still at offset 0 lost the first snapshot when it was replaced.
  const lossy = source.read(0);
  expect(lossy).toMatchObject({ text: "two", lossy: true });
  expect(lossy.nextOffset).toBe(6);

  // Once it catches up it receives nothing further for the same snapshot.
  expect(source.read(lossy.nextOffset).text).toBe("");
});
