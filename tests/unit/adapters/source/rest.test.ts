import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock axios — axios-retry attaches to the client, so we mock the whole module
// before the adapter imports it.
vi.mock("axios", () => {
  const get = vi.fn();
  const instance = {
    get,
    defaults: { headers: {} },
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  };
  const create = vi.fn(() => instance);
  return {
    default: { create, __get: get, __instance: instance },
  };
});
vi.mock("axios-retry", () => ({
  default: vi.fn(),
  exponentialDelay: vi.fn(),
  isNetworkOrIdempotentRequestError: () => false,
}));

const axiosModule = (await import("axios")) as unknown as {
  default: { __get: ReturnType<typeof vi.fn> };
};
const { RestSourceAdapter } = await import("../../../../src/adapters/source/rest.js");
const { StagingStore } = await import("../../../../src/staging/index.js");
const { SourceError } = await import("../../../../src/utils/errors.js");

import type { RunConfig, SourceConfig } from "../../../../src/config/types.js";

const BASE_RUN: RunConfig = {
  mode: "full",
  batchSize: 500,
  onError: "continue",
  logLevel: "info",
  dryRun: false,
  outputDir: "./output",
  stagingDb: "",
};

describe("RestSourceAdapter", () => {
  let store: InstanceType<typeof StagingStore>;

  beforeEach(async () => {
    store = new StagingStore(":memory:");
    await store.open();
    axiosModule.default.__get.mockReset();
  });

  afterEach(async () => {
    await store.close();
  });

  it("extracts a single-page JSON array (no pagination)", async () => {
    axiosModule.default.__get.mockResolvedValueOnce({
      data: [
        { id: 1, name: "a" },
        { id: 2, name: "b" },
      ],
    });
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/things",
      delimiter: ",",
      encoding: "utf-8",
    };
    await adapter.connect(config);
    const result = await adapter.extract(config, store, BASE_RUN, () => {});
    expect(result.rowsExtracted).toBe(2);
    await adapter.disconnect();
  });

  it("flattens nested JSON with __ separator", async () => {
    axiosModule.default.__get.mockResolvedValueOnce({
      data: [{ id: 1, address: { line1: "abc", postCode: "SW1A 1AA" } }],
    });
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/x",
      delimiter: ",",
      encoding: "utf-8",
    };
    await adapter.connect(config);
    await adapter.extract(config, store, BASE_RUN, () => {});
    const cols = await store.columnNames("stg_raw");
    expect(cols).toContain("address__line1");
    expect(cols).toContain("address__postCode");
  });

  it("offset pagination walks all pages until short chunk", async () => {
    axiosModule.default.__get
      .mockResolvedValueOnce({ data: { items: [{ id: 1 }, { id: 2 }], total: 3 } })
      .mockResolvedValueOnce({ data: { items: [{ id: 3 }], total: 3 } });
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/x",
      delimiter: ",",
      encoding: "utf-8",
      pagination: {
        type: "offset",
        pageSize: 2,
        pageParam: "skip",
        totalField: "total",
        dataField: "items",
      },
    };
    await adapter.connect(config);
    const result = await adapter.extract(config, store, BASE_RUN, () => {});
    expect(result.rowsExtracted).toBe(3);
  });

  it("page pagination stops when chunk < pageSize", async () => {
    axiosModule.default.__get
      .mockResolvedValueOnce({ data: { items: [{ id: 1 }, { id: 2 }] } })
      .mockResolvedValueOnce({ data: { items: [{ id: 3 }] } });
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/x",
      delimiter: ",",
      encoding: "utf-8",
      pagination: {
        type: "page",
        pageSize: 2,
        pageParam: "page",
        dataField: "items",
      },
    };
    await adapter.connect(config);
    const result = await adapter.extract(config, store, BASE_RUN, () => {});
    expect(result.rowsExtracted).toBe(3);
  });

  it("cursor pagination terminates when cursor is null", async () => {
    axiosModule.default.__get
      .mockResolvedValueOnce({
        data: { items: [{ id: 1 }, { id: 2 }], nextCursor: "abc" },
      })
      .mockResolvedValueOnce({
        data: { items: [{ id: 3 }], nextCursor: null },
      });
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/x",
      delimiter: ",",
      encoding: "utf-8",
      pagination: {
        type: "cursor",
        pageSize: 2,
        dataField: "items",
        cursorField: "nextCursor",
        cursorParam: "cursor",
      },
    };
    await adapter.connect(config);
    const result = await adapter.extract(config, store, BASE_RUN, () => {});
    expect(result.rowsExtracted).toBe(3);
  });

  // DAG-412: the earlier pagination tests assert only rowsExtracted, so a request
  // that omitted or misnamed the page-size parameter passed them. These assert
  // the params object actually handed to axios on every request.
  describe("query params on the wire (DAG-412)", () => {
    type Pagination = NonNullable<SourceConfig["pagination"]>;

    async function paramsSent(
      pagination: Pagination,
      pages: unknown[],
    ): Promise<(Record<string, unknown> | undefined)[]> {
      for (const body of pages) axiosModule.default.__get.mockResolvedValueOnce({ data: body });
      const adapter = new RestSourceAdapter();
      const config: SourceConfig = {
        adapter: "rest",
        endpoint: "https://api.example.com/x",
        delimiter: ",",
        encoding: "utf-8",
        pagination,
      };
      await adapter.connect(config);
      await adapter.extract(config, store, BASE_RUN, () => {});
      await adapter.disconnect();
      const calls = axiosModule.default.__get.mock.calls as [
        string,
        { params?: Record<string, unknown> },
      ][];
      expect(calls).toHaveLength(pages.length);
      return calls.map(([, opts]) => opts.params);
    }

    // Key order matters as well as values: axios serialises params in insertion
    // order, so toStrictEqual alone would not pin the query string.
    function expectWire(
      actual: (Record<string, unknown> | undefined)[],
      expected: Record<string, unknown>[],
    ): void {
      expect(actual).toStrictEqual(expected);
      expect(actual.map((p) => Object.keys(p ?? {}))).toStrictEqual(
        expected.map((p) => Object.keys(p)),
      );
    }

    const twoThenOne = (
      field: string,
      extra: (i: number) => Record<string, unknown> = () => ({}),
    ) => [
      { [field]: [{ id: 1 }, { id: 2 }], ...extra(0) },
      { [field]: [{ id: 3 }], ...extra(1) },
    ];

    it("offset without sizeParam sends `limit`, exactly as before", async () => {
      const params = await paramsSent(
        { type: "offset", pageSize: 2, pageParam: "skip", dataField: "items" },
        twoThenOne("items"),
      );
      expectWire(params, [
        { skip: 0, limit: 2 },
        { skip: 2, limit: 2 },
      ]);
    });

    // Pins today's default, including the offset value going out as `page=`.
    // Changing that default is DAG-448's call; update this test with it.
    it("offset with no pageParam either keeps the `page` + `limit` defaults", async () => {
      const params = await paramsSent({ type: "offset", pageSize: 2 }, twoThenOne("data"));
      expectWire(params, [
        { page: 0, limit: 2 },
        { page: 2, limit: 2 },
      ]);
    });

    it("offset with sizeParam sends the size under that name instead of `limit`", async () => {
      const params = await paramsSent(
        { type: "offset", pageSize: 2, pageParam: "skip", sizeParam: "top", dataField: "items" },
        twoThenOne("items"),
      );
      expectWire(params, [
        { skip: 0, top: 2 },
        { skip: 2, top: 2 },
      ]);
    });

    it("page without sizeParam sends `pageSize`, exactly as before", async () => {
      const params = await paramsSent(
        { type: "page", pageSize: 2, pageParam: "page", dataField: "items" },
        twoThenOne("items"),
      );
      expectWire(params, [
        { page: 1, pageSize: 2 },
        { page: 2, pageSize: 2 },
      ]);
    });

    it("page with sizeParam sends the size under that name instead of `pageSize`", async () => {
      const params = await paramsSent(
        { type: "page", pageSize: 2, pageParam: "p", sizeParam: "per_page", dataField: "items" },
        twoThenOne("items"),
      );
      expectWire(params, [
        { p: 1, per_page: 2 },
        { p: 2, per_page: 2 },
      ]);
    });

    it("cursor without sizeParam sends no size: empty first request, cursor only after", async () => {
      const params = await paramsSent(
        { type: "cursor", pageSize: 2, dataField: "items", cursorField: "next", cursorParam: "c" },
        twoThenOne("items", (i) => ({ next: i === 0 ? "abc" : null })),
      );
      expectWire(params, [{}, { c: "abc" }]);
    });

    it("cursor with sizeParam sends the size on the first request AND every later one", async () => {
      const params = await paramsSent(
        {
          type: "cursor",
          pageSize: 2,
          sizeParam: "limit",
          dataField: "items",
          cursorField: "next",
          cursorParam: "cursor",
        },
        [
          { items: [{ id: 1 }, { id: 2 }], next: "abc" },
          { items: [{ id: 3 }, { id: 4 }], next: "def" },
          { items: [{ id: 5 }], next: null },
        ],
      );
      expectWire(params, [{ limit: 2 }, { cursor: "abc", limit: 2 }, { cursor: "def", limit: 2 }]);
    });

    it.each<[string, Pagination]>([
      [
        "cursor, explicit cursorParam",
        {
          type: "cursor",
          pageSize: 2,
          sizeParam: "c",
          cursorParam: "c",
          cursorField: "next",
          dataField: "items",
        },
      ],
      [
        "cursor, default cursorParam",
        {
          type: "cursor",
          pageSize: 2,
          sizeParam: "cursor",
          cursorField: "next",
          dataField: "items",
        },
      ],
      [
        "offset, explicit pageParam",
        { type: "offset", pageSize: 2, sizeParam: "skip", pageParam: "skip", dataField: "items" },
      ],
      [
        "page, default pageParam",
        { type: "page", pageSize: 2, sizeParam: "page", dataField: "items" },
      ],
    ])(
      "rejects a sizeParam that clashes with the position param (%s) before any request",
      async (_label, pagination) => {
        const adapter = new RestSourceAdapter();
        const config: SourceConfig = {
          adapter: "rest",
          endpoint: "https://api.example.com/x",
          delimiter: ",",
          encoding: "utf-8",
          pagination,
        };
        await adapter.connect(config);
        await expect(adapter.extract(config, store, BASE_RUN, () => {})).rejects.toThrow(
          /sizeParam .* clashes with the (cursorParam|pageParam)/,
        );
        expect(axiosModule.default.__get).not.toHaveBeenCalled();
      },
    );

    it("cursor with sizeParam but no cursorParam defaults the cursor name to `cursor`", async () => {
      const params = await paramsSent(
        { type: "cursor", pageSize: 2, sizeParam: "n", dataField: "items", cursorField: "next" },
        twoThenOne("items", (i) => ({ next: i === 0 ? "abc" : null })),
      );
      expectWire(params, [{ n: 2 }, { cursor: "abc", n: 2 }]);
    });
  });

  it("honours a custom targetTable (Phase 3 prep Change 1)", async () => {
    axiosModule.default.__get.mockResolvedValueOnce({ data: [{ id: 1 }] });
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/x",
      delimiter: ",",
      encoding: "utf-8",
    };
    await adapter.connect(config);
    const result = await adapter.extract(config, store, BASE_RUN, () => {}, "stg_raw_rest");
    expect(result.tableName).toBe("stg_raw_rest");
  });

  it("throws SourceError when axios fails", async () => {
    axiosModule.default.__get.mockRejectedValueOnce(new Error("network down"));
    const adapter = new RestSourceAdapter();
    const config: SourceConfig = {
      adapter: "rest",
      endpoint: "https://api.example.com/x",
      delimiter: ",",
      encoding: "utf-8",
    };
    await adapter.connect(config);
    await expect(adapter.extract(config, store, BASE_RUN, () => {})).rejects.toBeInstanceOf(
      SourceError,
    );
  });
});
