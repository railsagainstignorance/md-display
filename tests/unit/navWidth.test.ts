import { describe, expect, it } from "vitest";
import { nextNavWidth } from "../../src/ui/navWidth";

describe("nextNavWidth", () => {
  it("cycles full → narrow → closed and back to full", () => {
    expect(nextNavWidth("full")).toBe("narrow");
    expect(nextNavWidth("narrow")).toBe("closed");
    expect(nextNavWidth("closed")).toBe("full");
  });
});
