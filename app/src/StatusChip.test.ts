/// <reference path="./vite-env.d.ts" />
import { expect, it } from "vitest";
import { render } from "svelte/server";
import StatusChip from "./StatusChip.svelte";

const chip = (id: string, label: string, in_package: boolean, closed = false): string =>
  render(StatusChip, {
    props: {
      closed,
      id,
      def: { id, label, applies_to: ["proposal"], decided: true, in_package },
      entry: { id: "1", status: id, asAmended: true },
    },
  })
    .body.replace(/<!--.*?-->|<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

it("words an amended decision by what the status does, not by its id", () => {
  expect(chip("declined", "Declined", false)).toBe("Declined, with its amendments");
  expect(chip("cut", "Cut", true)).toBe("Cut as amended");
});

it("says whose status it is once the cycle has closed", () => {
  expect(chip("cut", "Cut", true, true)).toBe("Committee: Cut as amended");
});
