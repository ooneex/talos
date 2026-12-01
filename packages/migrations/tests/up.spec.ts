import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import type { SQL } from "bun";

import { MIGRATIONS_CONTAINER } from "@/container";
import type { IMigrationDatabase } from "@/types";
import { up } from "@/up";

class ExitError extends Error {}

// `Bun.argv` itself is read-only, so its content is swapped in place.
const setArgv = (args: string[]): void => {
  Bun.argv.splice(0, Bun.argv.length, ...args);
};

const createDatabase = (statements: string[]): IMigrationDatabase => {
  const client = (async (strings: TemplateStringsArray) => {
    statements.push(strings.join("?"));

    return [];
  }) as unknown as SQL;

  return {
    getSource: () => ({
      options: { type: "postgres", url: "postgres://localhost/talos" },
      isInitialized: true,
      client,
      initialize: async () => undefined,
      destroy: async () => undefined,
    }),
  };
};

describe("up", () => {
  const argv = [...Bun.argv];
  let registered: typeof MIGRATIONS_CONTAINER = [];
  let exit: ReturnType<typeof spyOn>;

  beforeEach(() => {
    registered = MIGRATIONS_CONTAINER.splice(0);
    exit = spyOn(process, "exit").mockImplementation(() => {
      throw new ExitError();
    });
  });

  afterEach(() => {
    setArgv(argv);
    MIGRATIONS_CONTAINER.push(...registered);
    exit.mockRestore();
  });

  test("should drop the database even when no migration is registered", async () => {
    const statements: string[] = [];
    setArgv(["bun", "up.ts", "--drop"]);

    await expect(up({ database: createDatabase(statements) })).rejects.toBeInstanceOf(ExitError);

    expect(statements).toEqual(["DROP SCHEMA public CASCADE", "CREATE SCHEMA public"]);
    expect(exit).toHaveBeenCalledWith(0);
  });

  test("should leave the database alone when no migration is registered and --drop is not given", async () => {
    const statements: string[] = [];
    setArgv(["bun", "up.ts"]);

    await expect(up({ database: createDatabase(statements) })).rejects.toBeInstanceOf(ExitError);

    expect(statements).toEqual([]);
    expect(exit).toHaveBeenCalledWith(0);
  });
});
