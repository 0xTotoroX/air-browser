import { expect, test } from "bun:test";
import { migrateBrowserOrder, GROUP_ORDER } from "./src/browser-migration";
import { readSites } from "./src/site-bookmarks";
import { groupKeys } from "./src/group-order";
import { applySavedOrder } from "./src/utils";

test("browser upgrade retains manual order and fresh data replaces the default list", () => {
  const input = readSites({ lists: [
    { title: "Work", items: [{ name: "Docs", url: "https://example.org/docs" }] },
    { title: "Home", items: [{ name: "Notes", url: "https://example.org/notes" }] },
  ] });
  const keys = groupKeys(input.lists);
  const map = new Map([["chibi.group-order.v1", JSON.stringify([...keys].reverse())]]);
  const storage = { getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); } };
  expect(applySavedOrder(keys, JSON.parse(migrateBrowserOrder(storage)!))).toEqual([...keys].reverse());
  map.set(GROUP_ORDER, JSON.stringify(keys));
  expect(JSON.parse(migrateBrowserOrder(storage)!)).toEqual(keys);
  expect(input.lists.flatMap(group => group.items).map(site => site.url)).toEqual([
    "https://example.org/docs", "https://example.org/notes",
  ]);
});
