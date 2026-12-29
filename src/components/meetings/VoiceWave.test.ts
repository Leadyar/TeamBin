import { expect, it } from "vitest";
import { addWaitingLevels, noLevels } from "./VoiceWave";

it("moves the meeting's wave by one chunk, also when nothing is heard", () => {
  const levels = noLevels();
  const waiting = [0.1, 0.2, 0.3, 0.4];
  addWaitingLevels(levels, waiting);
  expect(levels.bars).toEqual([0.1, 0.2, 0.3]);
  addWaitingLevels(levels, waiting);
  expect(levels.bars.slice(3)).toEqual([0.4, 0.4, 0.4]);
  addWaitingLevels(levels, waiting);
  expect(levels.bars.slice(6)).toEqual([0, 0, 0]);
});
