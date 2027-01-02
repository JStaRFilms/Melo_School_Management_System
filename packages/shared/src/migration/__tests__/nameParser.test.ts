import { describe, expect, it } from "vitest";
import { parseHumanName } from "../nameParser";

describe("nameParser", () => {
  it("parses Nigerian surname comma format: 'ADEYEMI, Babatunde Tunde'", () => {
    const result = parseHumanName("ADEYEMI, Babatunde Tunde");
    expect(result.lastName).toBe("Adeyemi");
    expect(result.firstName).toBe("Babatunde");
    expect(result.middleName).toBe("Tunde");
    expect(result.fullName).toBe("Babatunde Tunde Adeyemi");
  });

  it("handles compound prefixes and hyphenated names", () => {
    const hyphenResult = parseHumanName("Okafor-Smith, Chioma");
    expect(hyphenResult.lastName).toBe("Okafor-Smith");
    expect(hyphenResult.firstName).toBe("Chioma");

    const vanDerResult = parseHumanName("Lucas van der Beek");
    expect(vanDerResult.firstName).toBe("Lucas");
    expect(vanDerResult.lastName).toBe("Van Der Beek");
  });

});
