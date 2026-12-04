import { test, expect } from "@playwright/test";

test("cold mobile defers the inactive welcome until selected", async ({ page, context }, testInfo) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  // Keep the six-second slideshow from selecting another image during the
  // initial-load measurement. Manual navigation is still exercised below.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 150, downloadThroughput: 200_000,
    uploadThroughput: 75_000, connectionType: "cellular3g",
  });
  const requests: string[] = [];
  const transfers = new Map<string, number>();
  const assetRequests = new Map<string, string>();
  cdp.on("Network.requestWillBeSent", event => {
    const url = new URL(event.request.url);
    if (!url.pathname.startsWith("/review/obhis/assets/")) return;
    const key = url.pathname.slice("/review/obhis/assets/".length);
    requests.push(key);
    assetRequests.set(event.requestId, key);
  });
  cdp.on("Network.loadingFinished", event => {
    const key = assetRequests.get(event.requestId);
    if (key) transfers.set(key, (transfers.get(key) ?? 0) + event.encodedDataLength);
  });
  await page.route("https://fonts.googleapis.com/**", route => route.fulfill({ contentType: "text/css", body: "" }));
  await page.goto("/review/obhis", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".scene-controls")).toBeVisible({ timeout: 120_000 });
  await page.waitForLoadState("networkidle", { timeout: 120_000 });
  const initial = {
    viewport: "390x844", latencyMs: 150, downloadBytesPerSecond: 200_000,
    reducedMotion: true, scrollY: await page.evaluate(() => scrollY),
    requests: [...requests], transferBytes: Object.fromEntries(transfers),
    totalTransferBytes: [...transfers.values()].reduce((total, bytes) => total + bytes, 0),
    resources: await page.evaluate(() => performance.getEntriesByType("resource")
      .filter(entry => entry.name.includes("/review/obhis/assets/"))
      .map(entry => {
        const resource = entry as PerformanceResourceTiming;
        return { key: new URL(resource.name).pathname.split("/").at(-1), transferSize: resource.transferSize, encodedBodySize: resource.encodedBodySize };
      })),
  };
  console.log("Olive initial mobile images", JSON.stringify(initial));
  await testInfo.attach("initial-mobile-image-transfers", { body: JSON.stringify(initial, null, 2), contentType: "application/json" });
  expect(initial.scrollY).toBe(0);
  expect(requests).toContain("hero-cutout");
  expect(requests).toContain("classroom-moment");
  expect(requests).not.toContain("you-hero");
  await expect(page.locator(".olive-art img")).toHaveAttribute("fetchpriority", "high");

  const positions = () => page.locator("#our-school,#school-life,#campuses").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().top + scrollY));
  const before = await positions();
  const you = page.locator(".you-art img");
  const alt = await you.getAttribute("alt");
  await page.locator('[data-scene-choice="you"]').click();
  await expect.poll(() => you.evaluate(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0), { timeout: 30_000 }).toBe(true);
  expect(requests.filter(key => key === "you-hero")).toHaveLength(1);
  expect(await you.getAttribute("alt")).toBe(alt);
  expect(await positions()).toEqual(before);
  await page.locator('[data-scene-choice="olive"]').click();
  await page.locator('[data-scene-choice="you"]').click();
  expect(requests.filter(key => key === "you-hero")).toHaveLength(1);
  expect(await positions()).toEqual(before);
});
