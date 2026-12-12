import { expect, test } from "bun:test"
import { readUsage } from "./collect-usage"

test("Kenari collector binds one workspace, excludes private fields and ignores ungranted perks", async () => {
  const perk = { model: "qwen4-35b-a3b-uncensored", scope: "workspace", granted: true,
    cap: 10_000_000, used: 123, reset: "daily", resets_at: 1797120000, expires_at: 1797552000 }
  const clock = Date.now, request = globalThis.fetch
  const location = Object.getOwnPropertyDescriptor(globalThis, "location")
  const origin = "https://kenari.id"
  let workspace = "private-id"
  let switching = false
  try {
    Object.defineProperty(globalThis, "location", { value: { origin }, configurable: true })
    Date.now = () => Date.parse("2026-12-12T12:00:00Z")
    globalThis.fetch = (async (url, init) => {
      expect(init?.credentials).toBe("include")
      if (url === "/api/me") return Response.json({ workspace: { id: workspace } })
      expect(url).toBe("/api/subscription")
      if (switching) workspace = "other"
      return Response.json({ perks: [perk], private: "secret" })
    }) as typeof fetch
    const read = () => readUsage("kenari", origin)
    const result = await read()
    expect(result.account.windows).toEqual([{ label: "Daily tokens", unit: "tokens", used: 123, limit: 10_000_000, resets: "2026-12-13T00:00:00.000Z" }])
    expect(JSON.stringify(result)).not.toMatch(/private-id|secret/)
    perk.granted = false
    expect((await read()).account.windows).toEqual([])
    switching = true
    await expect(read()).rejects.toThrow()
  } finally {
    Date.now = clock
    globalThis.fetch = request
    if (location) Object.defineProperty(globalThis, "location", location)
    else Reflect.deleteProperty(globalThis, "location")
  }
})
