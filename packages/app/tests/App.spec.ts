import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { AppEnv } from "@talosjs/app-env";
import { container } from "@talosjs/container";
import { Exception } from "@talosjs/exception";
import { HttpResponse } from "@talosjs/http-response";
import { HttpStatus } from "@talosjs/http-status";
import type { IMailer } from "@talosjs/mailer";
import { RoleException } from "@talosjs/role";
import { router } from "@talosjs/routing";

import { App } from "@/App";
import type { AppConfigType } from "@/types";

// mock.module is hoisted by bun:test before static imports resolve
let generateRolesTypesMock!: ReturnType<typeof mock<(_config: unknown) => string>>;

mock.module("@talosjs/role", () => {
  generateRolesTypesMock = mock((_config: unknown) => "/* mocked role types */");

  class MockRoleException extends Error {
    public readonly key: string;
    constructor(key: string) {
      super(key);
      this.key = key;
    }
  }

  const mockValidateConfig = (config: { roles: Record<string, unknown>; hierarchy: Record<string, unknown> }): void => {
    const required = ["GUEST", "TRIAL_USER", "USER", "PREMIUM_USER", "ADMIN", "SUPER_ADMIN", "SYSTEM"];
    for (const key of required) {
      if (!config.roles[key]) throw new MockRoleException(`roles.${key}`);
    }
    for (const [roleKey, entry] of Object.entries(config.hierarchy)) {
      const e = entry as Record<string, unknown>;
      if (typeof e.level !== "number" || !Number.isFinite(e.level)) throw new MockRoleException(roleKey);
      if (!e.description || !(e.description as string).trim()) throw new MockRoleException(roleKey);
    }
    for (const value of Object.values(config.roles)) {
      if (!config.hierarchy[value as string]) throw new MockRoleException(value as string);
    }
  };

  return {
    generateRolesTypes: generateRolesTypesMock,
    validateConfig: mockValidateConfig,
    RoleException: MockRoleException,
  };
});

class MockLogger {
  init = mock(() => {});
  info = mock(() => {});
  error = mock(() => {});
  warn = mock(() => {});
  debug = mock(() => {});
  log = mock(() => {});
  success = mock(() => {});
}

class MockCache {
  get = mock(() => null);
  set = mock(() => {});
}

class MockRateLimiter {
  check = mock(() => true);
}

const mailerConstructed = mock(() => {});

class MockMailer {
  constructor() {
    mailerConstructed();
  }
  send = mock(async (_config: unknown) => {});
}

class MockOnException {
  init = mock(() => {});
  info = mock(() => {});
  error = mock(() => {});
  warn = mock(() => {});
  debug = mock(() => {});
  log = mock(() => {});
  success = mock(() => {});
}

class MockOnStart {
  handle = mock(() => {});
}

class MockOnStop {
  handle = mock((_server: unknown): void | Promise<void> => {});
}

// Register mock classes with the container before tests run
container.add(MockLogger);
container.add(MockCache);
container.add(MockRateLimiter);
container.add(MockOnException);
container.add(MockOnStart);
container.add(MockOnStop);

const createMockConfig = (overrides: Record<string, unknown> = {}): AppConfigType => {
  const base = {
    routing: { prefix: "/api/v1" },
    loggers: [MockLogger as unknown as AppConfigType["loggers"][0]],
  };
  return { ...base, ...overrides } as unknown as AppConfigType;
};

describe("App", () => {
  const originalEnv = { ...Bun.env };

  beforeEach(() => {
    Bun.env.APP_ENV = "development";
    Bun.env.PORT = "3000";
    Bun.env.HOST_NAME = "localhost";
    container.add(AppEnv);
  });

  afterEach(() => {
    Bun.env.APP_ENV = originalEnv.APP_ENV;
    Bun.env.PORT = originalEnv.PORT;
    Bun.env.HOST_NAME = originalEnv.HOST_NAME;
  });

  describe("service registration", () => {
    test("resolves no service while constructing, so .env.yml loads first", () => {
      container.removeConstant("cache");
      container.removeConstant("rateLimiter");
      container.removeConstant("logger");

      const config = createMockConfig({
        cache: MockCache as unknown as AppConfigType["cache"],
        rateLimiter: MockRateLimiter as unknown as AppConfigType["rateLimiter"],
      });

      new App(config);

      expect(container.hasConstant("cache")).toBe(false);
      expect(container.hasConstant("rateLimiter")).toBe(false);
      expect(container.hasConstant("logger")).toBe(false);
    });

    test("initializes loggers and adds them to container", async () => {
      const config = createMockConfig();

      await new App(config).init();

      expect(container.has(MockLogger)).toBe(true);
    });

    test("calls init on each logger", async () => {
      const config = createMockConfig();

      await new App(config).init();

      const logger = container.get(MockLogger) as MockLogger;
      expect(logger.init).toHaveBeenCalled();
    });

    test("registers AppEnv in container if not already present", async () => {
      container.remove(AppEnv);

      const config = createMockConfig();
      await new App(config).init();

      expect(container.has(AppEnv)).toBe(true);
    });

    test("registers cron jobs in the container when provided", async () => {
      class TestCronJob {
        start = mock(() => {});
        stop = mock(() => {});
      }

      // Register TestCronJob with the container before using it
      container.add(TestCronJob);

      const config = createMockConfig({
        cronJobs: [TestCronJob as unknown as AppConfigType["cronJobs"] extends (infer T)[] | undefined ? T : never],
      });

      await new App(config).init();

      expect(container.has(TestCronJob)).toBe(true);
    });

    test("adds cache to container and registers constant when provided", async () => {
      const config = createMockConfig({
        cache: MockCache as unknown as AppConfigType["cache"],
      });

      await new App(config).init();

      expect(container.has(MockCache)).toBe(true);
      expect(container.hasConstant("cache")).toBe(true);
    });

    test("adds rateLimiter to container and registers constant when provided", async () => {
      const config = createMockConfig({
        rateLimiter: MockRateLimiter as unknown as AppConfigType["rateLimiter"],
      });

      await new App(config).init();

      expect(container.has(MockRateLimiter)).toBe(true);
      expect(container.hasConstant("rateLimiter")).toBe(true);
    });

    test("binds the mailer token without building the mailer when provided", async () => {
      container.removeConstant("mailer");
      mailerConstructed.mockClear();

      await new App(createMockConfig({ mailer: MockMailer as unknown as AppConfigType["mailer"] })).init();

      expect(container.has(MockMailer)).toBe(true);
      expect(container.hasConstant("mailer")).toBe(true);
      expect(mailerConstructed).not.toHaveBeenCalled();
    });

    test("delegates each send on the mailer token to the configured mailer", async () => {
      container.removeConstant("mailer");

      await new App(createMockConfig({ mailer: MockMailer as unknown as AppConfigType["mailer"] })).init();

      const config = { to: ["admin@example.com"], subject: "Welcome", content: "Hello" };
      await container.getConstant<IMailer>("mailer").send(config);

      expect(container.get<MockMailer>(MockMailer).send).toHaveBeenCalledWith(config);
    });

    test("rejects the send, not the token resolution, when the mailer cannot be built", async () => {
      container.removeConstant("mailer");
      class FailingMailer {
        constructor() {
          throw new Error("API key is required");
        }
        send = mock(async () => {});
      }

      await new App(createMockConfig({ mailer: FailingMailer as unknown as AppConfigType["mailer"] })).init();

      const mailer = container.getConstant<IMailer>("mailer");
      await expect(mailer.send({ to: ["admin@example.com"], subject: "Welcome", content: "Hello" })).rejects.toThrow(
        "API key is required",
      );
    });

    test("does not bind the mailer token when no mailer is configured", async () => {
      container.removeConstant("mailer");

      await new App(createMockConfig()).init();

      expect(container.hasConstant("mailer")).toBe(false);
    });

    test("adds onException to container and registers exception.logger constant when provided", async () => {
      const config = createMockConfig({
        onException: MockOnException as unknown as AppConfigType["onException"],
      });

      await new App(config).init();

      expect(container.has(MockOnException)).toBe(true);
      expect(container.hasConstant("exception.logger")).toBe(true);
    });

    test("adds onStart to container and registers app.event.start constant when provided", async () => {
      const config = createMockConfig({
        onStart: MockOnStart as unknown as AppConfigType["onStart"],
      });

      await new App(config).init();

      expect(container.has(MockOnStart)).toBe(true);
      expect(container.hasConstant("app.event.start")).toBe(true);
    });

    test("adds onStop to container and registers app.event.stop constant when provided", async () => {
      const config = createMockConfig({
        onStop: MockOnStop as unknown as AppConfigType["onStop"],
      });

      await new App(config).init();

      expect(container.has(MockOnStop)).toBe(true);
      expect(container.hasConstant("app.event.stop")).toBe(true);
    });

    test("registers logger constant", async () => {
      const config = createMockConfig();

      await new App(config).init();

      expect(container.hasConstant("logger")).toBe(true);
    });

    test("handles config without optional dependencies", async () => {
      const config = createMockConfig();

      const app = await new App(config).init();

      expect(app).toBeInstanceOf(App);
    });

    test("processes multiple loggers and calls init on each", async () => {
      class Logger1 {
        init = mock(() => {});
        info = mock(() => {});
        error = mock(() => {});
        warn = mock(() => {});
        debug = mock(() => {});
        log = mock(() => {});
        success = mock(() => {});
      }
      class Logger2 {
        init = mock(() => {});
        info = mock(() => {});
        error = mock(() => {});
        warn = mock(() => {});
        debug = mock(() => {});
        log = mock(() => {});
        success = mock(() => {});
      }

      // Register loggers with the container before using them
      container.add(Logger1);
      container.add(Logger2);

      const config = createMockConfig({
        loggers: [Logger1 as unknown as AppConfigType["loggers"][0], Logger2 as unknown as AppConfigType["loggers"][0]],
      });

      await new App(config).init();

      expect(container.has(Logger1)).toBe(true);
      expect(container.has(Logger2)).toBe(true);
      const logger1 = container.get(Logger1) as Logger1;
      const logger2 = container.get(Logger2) as Logger2;
      expect(logger1.init).toHaveBeenCalled();
      expect(logger2.init).toHaveBeenCalled();
    });

    test("registers each configured class the container does not hold yet", async () => {
      class FreshLogger {
        init = mock(() => {});
        info = mock(() => {});
        error = mock(() => {});
        warn = mock(() => {});
        debug = mock(() => {});
        log = mock(() => {});
        success = mock(() => {});
      }
      class FreshOnException extends FreshLogger {}
      class FreshOnStart {
        handle = mock(() => {});
      }
      class FreshOnStop {
        handle = mock(() => {});
      }
      class FreshCache {
        get = mock(() => null);
        set = mock(() => {});
      }
      class FreshRateLimiter {
        check = mock(() => true);
      }
      class FreshCron {
        start = mock(() => {});
      }
      const fresh = [FreshLogger, FreshOnException, FreshOnStart, FreshOnStop, FreshCache, FreshRateLimiter, FreshCron];

      expect(fresh.map((target) => container.has(target))).toEqual(fresh.map(() => false));

      // The container is shared by every test: put back the constants this one replaces.
      const tokens = ["logger", "exception.logger", "app.event.start", "app.event.stop", "cache", "rateLimiter"];
      const saved = tokens.map((token) => [token, container.hasConstant(token), container.hasConstant(token) ? container.getConstant(token) : undefined] as const);
      const restore = () => {
        for (const [token, had, value] of saved) {
          if (had) container.addConstant(token, value);
          else if (container.hasConstant(token)) container.removeConstant(token);
        }
      };

      await new App(
        createMockConfig({
          loggers: [FreshLogger],
          onException: FreshOnException,
          onStart: FreshOnStart,
          onStop: FreshOnStop,
          cache: FreshCache,
          rateLimiter: FreshRateLimiter,
          cronJobs: [FreshCron],
        }),
      ).init();

      expect(fresh.map((target) => container.has(target))).toEqual(fresh.map(() => true));
      expect((container.get(FreshLogger) as FreshLogger).init).toHaveBeenCalledTimes(1);
      expect(container.getConstant("exception.logger")).toBe(container.get(FreshOnException));
      expect(container.getConstant("app.event.start")).toBe(container.get(FreshOnStart));
      expect(container.getConstant("app.event.stop")).toBe(container.get(FreshOnStop));
      expect(container.getConstant("cache")).toBe(container.get(FreshCache));
      expect(container.getConstant("rateLimiter")).toBe(container.get(FreshRateLimiter));

      restore();
    });

    test("registers multiple cron jobs in the container", async () => {
      class Cron1 {
        start = mock(() => {});
      }
      class Cron2 {
        start = mock(() => {});
      }

      // Register cron jobs with the container before using them
      container.add(Cron1);
      container.add(Cron2);

      const config = createMockConfig({
        cronJobs: [
          Cron1 as unknown as AppConfigType["cronJobs"] extends (infer T)[] | undefined ? T : never,
          Cron2 as unknown as AppConfigType["cronJobs"] extends (infer T)[] | undefined ? T : never,
        ],
      });

      await new App(config).init();

      expect(container.has(Cron1)).toBe(true);
      expect(container.has(Cron2)).toBe(true);
    });
  });

  describe("init", () => {
    test("returns App instance when all validations pass", async () => {
      Bun.env.APP_ENV = "development";
      Bun.env.PORT = "3000";
      Bun.env.HOST_NAME = "localhost";

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    test("throws Exception when APP_ENV is invalid", async () => {
      Bun.env.APP_ENV = "invalid_env";

      const config = createMockConfig();
      const app = new App(config);

      expect(app.init()).rejects.toThrow(Exception);
    });

    test("throws Exception with correct status when APP_ENV is invalid", async () => {
      Bun.env.APP_ENV = "invalid_env";

      const config = createMockConfig();
      const app = new App(config);

      try {
        await app.init();
        expect(true).toBe(false);
      } catch (error) {
        expect(error).toBeInstanceOf(Exception);
        expect((error as Exception).status).toBe(HttpStatus.Code.InternalServerError);
        expect((error as Exception).message).toContain(
          'Invalid APP_ENV "invalid_env": set the APP_ENV environment variable',
        );
        expect((error as Exception).key).toBe("INVALID_APP_ENV");
      }
    });

    test("throws Exception when PORT is invalid", async () => {
      Bun.env.APP_ENV = "development";
      Bun.env.PORT = "-1";

      const config = createMockConfig();
      const app = new App(config);

      try {
        await app.init();
        expect(true).toBe(false);
      } catch (error) {
        expect(error).toBeInstanceOf(Exception);
        expect((error as Exception).message).toContain('Invalid PORT "-1": set the PORT environment variable');
        expect((error as Exception).key).toBe("INVALID_PORT");
      }
    });

    test("throws Exception when PORT is not a number", async () => {
      Bun.env.APP_ENV = "development";
      Bun.env.PORT = "not_a_port";

      const config = createMockConfig();
      const app = new App(config);

      try {
        await app.init();
        expect(true).toBe(false);
      } catch (error) {
        expect(error).toBeInstanceOf(Exception);
        expect((error as Exception).message).toContain("Invalid PORT");
        expect((error as Exception).message).toContain(
          "set the PORT environment variable to a number between 1 and 65535",
        );
        expect((error as Exception).key).toBe("INVALID_PORT");
      }
    });

    test("throws Exception when HOST_NAME is invalid", async () => {
      Bun.env.APP_ENV = "development";
      Bun.env.PORT = "3000";
      Bun.env.HOST_NAME = "invalid host name with spaces";

      const config = createMockConfig();
      const app = new App(config);

      try {
        await app.init();
        expect(true).toBe(false);
      } catch (error) {
        expect(error).toBeInstanceOf(Exception);
        expect((error as Exception).message).toContain("Invalid HOST_NAME");
        expect((error as Exception).message).toContain(
          "set the HOST_NAME environment variable to a valid hostname or IP address",
        );
        expect((error as Exception).key).toBe("INVALID_HOST_NAME");
      }
    });

    test("uses default port 3000 when PORT is not set", async () => {
      Bun.env.APP_ENV = "development";
      Bun.env.PORT = undefined;
      Bun.env.HOST_NAME = "localhost";

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    test("uses empty string for hostname when HOST_NAME is not set", async () => {
      Bun.env.APP_ENV = "development";
      Bun.env.PORT = "3000";
      Bun.env.HOST_NAME = undefined;

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    test("validates with production environment", async () => {
      Bun.env.APP_ENV = "production";
      Bun.env.PORT = "8080";
      Bun.env.HOST_NAME = "api.example.com";

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    test("validates with testing environment", async () => {
      Bun.env.APP_ENV = "testing";
      Bun.env.PORT = "4000";
      Bun.env.HOST_NAME = "test.localhost";

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    test("validates with staging environment", async () => {
      Bun.env.APP_ENV = "staging";
      Bun.env.PORT = "5000";
      Bun.env.HOST_NAME = "staging.example.com";

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    test("validates with local environment", async () => {
      Bun.env.APP_ENV = "local";
      Bun.env.PORT = "3000";
      Bun.env.HOST_NAME = "127.0.0.1";

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.init();

      expect(result).toBeInstanceOf(App);
    });

    describe("roles config", () => {
      const validRolesYml = `
roles:
  GUEST: ROLE_GUEST
  TRIAL_USER: ROLE_TRIAL_USER
  USER: ROLE_USER
  PREMIUM_USER: ROLE_PREMIUM_USER
  ADMIN: ROLE_ADMIN
  SUPER_ADMIN: ROLE_SUPER_ADMIN
  SYSTEM: ROLE_SYSTEM
hierarchy:
  ROLE_GUEST:
    level: 10
    description: Guest
  ROLE_TRIAL_USER:
    level: 15
    description: Trial user
  ROLE_USER:
    level: 20
    description: User
  ROLE_PREMIUM_USER:
    level: 35
    description: Premium user
  ROLE_ADMIN:
    level: 120
    description: Admin
  ROLE_SUPER_ADMIN:
    level: 130
    description: Super admin
  ROLE_SYSTEM:
    level: 999
    description: System
`.trim();

      let writeSpy: ReturnType<typeof spyOn>;

      beforeEach(() => {
        writeSpy = spyOn(Bun, "write").mockResolvedValue(0 as unknown as number);
        generateRolesTypesMock.mockClear();
      });

      afterEach(() => {
        writeSpy.mockRestore();
        if (container.hasConstant("app.roles")) {
          container.removeConstant("app.roles");
        }
      });

      test("skips roles registration when roles.yml does not exist", async () => {
        if (container.hasConstant("app.roles")) {
          container.removeConstant("app.roles");
        }

        const spy = spyOn(Bun, "file").mockImplementation(
          () => ({ exists: () => Promise.resolve(false) }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        const result = await app.init();

        expect(result).toBeInstanceOf(App);
        expect(container.hasConstant("app.roles")).toBe(false);
        spy.mockRestore();
      });

      test("registers app.roles constant when valid roles.yml exists", async () => {
        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(validRolesYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        expect(container.hasConstant("app.roles")).toBe(true);
        spy.mockRestore();
      });

      test("registered app.roles contains parsed roles and hierarchy", async () => {
        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(validRolesYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        const roles = container.getConstant("app.roles") as { roles: Record<string, string> };
        expect(roles.roles.GUEST).toBe("ROLE_GUEST");
        expect(roles.roles.SYSTEM).toBe("ROLE_SYSTEM");
        spy.mockRestore();
      });

      test("prefers the project root roles.yml over the running module", async () => {
        const rootYml = validRolesYml.replace("description: Guest", "description: RootGuest");
        const moduleYml = validRolesYml.replace("description: Guest", "description: ModuleGuest");

        let call = 0;
        const spy = spyOn(Bun, "file").mockImplementation((() => {
          const current = call++;
          return {
            exists: () => Promise.resolve(true),
            text: () => Promise.resolve(current === 0 ? rootYml : moduleYml),
          } as unknown as ReturnType<typeof Bun.file>;
        }) as unknown as typeof Bun.file);

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        const roles = container.getConstant("app.roles") as { hierarchy: Record<string, { description: string }> };
        expect(roles.hierarchy.ROLE_GUEST?.description).toBe("RootGuest");
        spy.mockRestore();
      });

      test("falls back to the running module roles.yml when the root has none", async () => {
        const moduleYml = validRolesYml.replace("description: Guest", "description: ModuleGuest");

        let call = 0;
        const spy = spyOn(Bun, "file").mockImplementation((() => {
          const current = call++;
          return {
            exists: () => Promise.resolve(current > 0),
            text: () => Promise.resolve(moduleYml),
          } as unknown as ReturnType<typeof Bun.file>;
        }) as unknown as typeof Bun.file);

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        const roles = container.getConstant("app.roles") as { hierarchy: Record<string, { description: string }> };
        expect(roles.hierarchy.ROLE_GUEST?.description).toBe("ModuleGuest");
        spy.mockRestore();
      });

      test("throws RoleException when roles.yml is missing required role keys", async () => {
        const invalidYml = `
roles:
  GUEST: ROLE_GUEST
hierarchy:
  ROLE_GUEST:
    level: 10
    description: Guest
`.trim();

        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(invalidYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);

        await expect(app.init()).rejects.toThrow(RoleException);
        spy.mockRestore();
      });

      test("throws RoleException when hierarchy entry is invalid", async () => {
        const invalidYml = `
roles:
  GUEST: ROLE_GUEST
  TRIAL_USER: ROLE_TRIAL_USER
  USER: ROLE_USER
  PREMIUM_USER: ROLE_PREMIUM_USER
  ADMIN: ROLE_ADMIN
  SUPER_ADMIN: ROLE_SUPER_ADMIN
  SYSTEM: ROLE_SYSTEM
hierarchy:
  ROLE_GUEST:
    level: 10
    description: Guest
  ROLE_TRIAL_USER:
    level: 15
    description: Trial user
  ROLE_USER:
    level: 20
    description: User
  ROLE_PREMIUM_USER:
    level: 35
    description: ""
  ROLE_ADMIN:
    level: 120
    description: Admin
  ROLE_SUPER_ADMIN:
    level: 130
    description: Super admin
  ROLE_SYSTEM:
    level: 999
    description: System
`.trim();

        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(invalidYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);

        expect(app.init()).rejects.toThrow(RoleException);
        spy.mockRestore();
      });

      test("calls generateRolesTypes with the parsed config when roles.yml exists in local env", async () => {
        Bun.env.APP_ENV = "local";
        container.add(AppEnv);

        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(validRolesYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        expect(generateRolesTypesMock).toHaveBeenCalledTimes(1);
        const [calledConfig] = generateRolesTypesMock.mock.calls[0] as [{ roles: Record<string, string> }];
        expect(calledConfig.roles.GUEST).toBe("ROLE_GUEST");
        spy.mockRestore();
      });

      test("writes generated types to roles.types.ts when roles.yml exists in local env", async () => {
        Bun.env.APP_ENV = "local";
        container.add(AppEnv);

        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(validRolesYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        expect(writeSpy).toHaveBeenCalledTimes(1);
        const [path, content] = writeSpy.mock.calls[0] as [string, string];
        expect(path).toContain("roles.types.ts");
        expect(content).toBe("/* mocked role types */");
        spy.mockRestore();
      });

      const mockRolesFiles = (rolesTypes: string | null) =>
        spyOn(Bun, "file").mockImplementation(((path: string) => {
          if (String(path).endsWith("roles.types.ts")) {
            return {
              exists: () => Promise.resolve(rolesTypes !== null),
              text: () => Promise.resolve(rolesTypes ?? ""),
            } as unknown as ReturnType<typeof Bun.file>;
          }

          return {
            exists: () => Promise.resolve(true),
            text: () => Promise.resolve(validRolesYml),
          } as unknown as ReturnType<typeof Bun.file>;
        }) as unknown as typeof Bun.file);

      test("leaves roles.types.ts untouched when its content is already up to date", async () => {
        Bun.env.APP_ENV = "local";
        container.add(AppEnv);
        const spy = mockRolesFiles("/* mocked role types */");

        await new App(createMockConfig()).init();
        await new App(createMockConfig()).init();

        expect(generateRolesTypesMock).toHaveBeenCalledTimes(2);
        expect(writeSpy).not.toHaveBeenCalled();
        spy.mockRestore();
      });

      test("writes roles.types.ts when it is missing", async () => {
        Bun.env.APP_ENV = "local";
        container.add(AppEnv);
        const spy = mockRolesFiles(null);

        await new App(createMockConfig()).init();

        expect(writeSpy).toHaveBeenCalledTimes(1);
        spy.mockRestore();
      });

      test("keeps booting when roles.types.ts cannot be written", async () => {
        Bun.env.APP_ENV = "local";
        container.add(AppEnv);
        const spy = mockRolesFiles("/* stale role types */");
        writeSpy.mockRejectedValue(new Error("EACCES: permission denied, open 'roles.types.ts'"));

        const app = await new App(createMockConfig()).init();

        expect(app).toBeInstanceOf(App);
        expect(writeSpy).toHaveBeenCalledTimes(1);
        expect(container.hasConstant("app.roles")).toBe(true);
        spy.mockRestore();
      });

      test("does not write roles types in non-local env but still registers app.roles", async () => {
        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(validRolesYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        expect(container.hasConstant("app.roles")).toBe(true);
        expect(generateRolesTypesMock).not.toHaveBeenCalled();
        expect(writeSpy).not.toHaveBeenCalled();
        spy.mockRestore();
      });

      test("does not call generateRolesTypes when roles.yml does not exist", async () => {
        const spy = spyOn(Bun, "file").mockImplementation(
          () => ({ exists: () => Promise.resolve(false) }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);
        await app.init();

        expect(generateRolesTypesMock).not.toHaveBeenCalled();
        expect(writeSpy).not.toHaveBeenCalled();
        spy.mockRestore();
      });

      test("does not call generateRolesTypes when validateConfig throws", async () => {
        const invalidYml = `
roles:
  GUEST: ROLE_GUEST
hierarchy:
  ROLE_GUEST:
    level: 10
    description: Guest
`.trim();

        const spy = spyOn(Bun, "file").mockImplementation(
          () =>
            ({
              exists: () => Promise.resolve(true),
              text: () => Promise.resolve(invalidYml),
            }) as unknown as ReturnType<typeof Bun.file>,
        );

        const config = createMockConfig();
        const app = new App(config);

        await expect(app.init()).rejects.toThrow(RoleException);
        expect(generateRolesTypesMock).not.toHaveBeenCalled();
        expect(writeSpy).not.toHaveBeenCalled();
        spy.mockRestore();
      });
    });
  });

  describe("run", () => {
    const fakeServer = { hostname: "0.0.0.0", port: 3000, protocol: "http" };

    test("calls the onStart handler with the server when onStart is provided", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const config = createMockConfig({
        onStart: MockOnStart as unknown as AppConfigType["onStart"],
      });
      const app = new App(config);

      const onStart = container.getConstant("app.event.start") as MockOnStart;
      onStart.handle.mockClear();

      const result = await app.run();

      expect(result).toBeInstanceOf(App);
      expect(onStart.handle).toHaveBeenCalledTimes(1);
      expect(onStart.handle).toHaveBeenCalledWith(fakeServer);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("does not call the onStart handler when onStart is not provided", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const sentinel = { handle: mock(() => {}) };
      container.addConstant("app.event.start", sentinel);

      const config = createMockConfig();
      const app = new App(config);

      const result = await app.run();

      expect(result).toBeInstanceOf(App);
      expect(sentinel.handle).not.toHaveBeenCalled();

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    describe("onStop", () => {
      type SignalListenerType = () => Promise<void>;

      const runWithOnStop = async (handle?: (server: unknown) => void | Promise<void>) => {
        const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
        const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);
        const listeners = new Map<string, SignalListenerType>();
        const onceSpy = spyOn(process, "once").mockImplementation(((event: string, listener: SignalListenerType) => {
          listeners.set(event, listener);
          return process;
        }) as never);
        const offSpy = spyOn(process, "off");

        const app = new App(createMockConfig({ onStop: MockOnStop as unknown as AppConfigType["onStop"] }));
        const onStop = container.getConstant("app.event.stop") as MockOnStop;
        onStop.handle.mockReset();
        if (handle) {
          onStop.handle.mockImplementation(handle);
        }

        await app.run();

        const restore = () => {
          serveSpy.mockRestore();
          exitSpy.mockRestore();
          onceSpy.mockRestore();
          offSpy.mockRestore();
        };

        return { listeners, onStop, exitSpy, offSpy, restore };
      };

      test("listens for SIGINT and SIGTERM when onStop is provided", async () => {
        const { listeners, onStop, restore } = await runWithOnStop();

        expect([...listeners.keys()].sort()).toEqual(["SIGINT", "SIGTERM"]);
        expect(onStop.handle).not.toHaveBeenCalled();

        restore();
      });

      test("calls the onStop handler with the server then exits with 0 on a signal", async () => {
        const { listeners, onStop, exitSpy, offSpy, restore } = await runWithOnStop();
        const stop = listeners.get("SIGTERM") as SignalListenerType;

        await stop();

        expect(onStop.handle).toHaveBeenCalledTimes(1);
        expect(onStop.handle).toHaveBeenCalledWith(fakeServer);
        expect(offSpy).toHaveBeenCalledWith("SIGINT", stop);
        expect(offSpy).toHaveBeenCalledWith("SIGTERM", stop);
        expect(exitSpy).toHaveBeenCalledWith(0);

        restore();
      });

      test("exits with 1 when the onStop handler throws", async () => {
        const { listeners, exitSpy, restore } = await runWithOnStop(() => {
          throw new Exception("Stop failed");
        });

        await (listeners.get("SIGINT") as SignalListenerType)();

        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(exitSpy).not.toHaveBeenCalledWith(0);

        restore();
      });

      test("does not listen for signals when onStop is not provided", async () => {
        const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
        const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);
        const onceSpy = spyOn(process, "once");

        await new App(createMockConfig()).run();

        expect(onceSpy).not.toHaveBeenCalledWith("SIGINT", expect.any(Function));
        expect(onceSpy).not.toHaveBeenCalledWith("SIGTERM", expect.any(Function));

        serveSpy.mockRestore();
        exitSpy.mockRestore();
        onceSpy.mockRestore();
      });
    });

    test("starts every configured cron job", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      class CronA {
        start = mock(() => {});
      }
      class CronB {
        start = mock(() => {});
      }
      container.add(CronA);
      container.add(CronB);

      const config = createMockConfig({
        cronJobs: [
          CronA as unknown as AppConfigType["cronJobs"] extends (infer T)[] | undefined ? T : never,
          CronB as unknown as AppConfigType["cronJobs"] extends (infer T)[] | undefined ? T : never,
        ],
      });
      const app = new App(config);

      await app.run();

      expect((container.get(CronA) as CronA).start).toHaveBeenCalledTimes(1);
      expect((container.get(CronB) as CronB).start).toHaveBeenCalledTimes(1);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("uses the wildcard route for missing paths and runs the configured CORS middleware", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      class CorsMiddleware {
        handler = mock((context: import("@talosjs/controller").ContextType) => Promise.resolve(context));
      }
      container.add(CorsMiddleware);

      const app = new App(
        createMockConfig({
          cors: CorsMiddleware as unknown as AppConfigType["cors"],
        }),
      );

      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as {
        routes: {
          "/*": (req: import("bun").BunRequest, server: import("bun").Server<unknown>) => Promise<Response>;
        };
      };

      const response = await serveOptions.routes["/*"](
        {
          cookies: { get: mock(() => null), set: mock(() => {}) },
          headers: new Headers(),
          method: "GET",
          url: "http://localhost/missing",
          params: {},
          json: mock(() => Promise.resolve({})),
          formData: mock(() => Promise.resolve(new FormData())),
        } as unknown as import("bun").BunRequest,
        {
          requestIP: mock(() => ({ address: "127.0.0.1" })),
        } as unknown as import("bun").Server<unknown>,
      );

      expect(response.status).toBe(HttpStatus.Code.NotFound);
      expect((container.get(CorsMiddleware) as CorsMiddleware).handler).toHaveBeenCalledTimes(1);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("answers 404 for a missing path when no CORS middleware is configured", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      await new App(createMockConfig()).run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as {
        routes: {
          "/*": (req: import("bun").BunRequest, server: import("bun").Server<unknown>) => Promise<Response>;
        };
      };
      const response = await serveOptions.routes["/*"](
        {
          cookies: { get: mock(() => null), set: mock(() => {}) },
          headers: new Headers(),
          method: "GET",
          url: "http://localhost/missing",
          params: {},
          json: mock(() => Promise.resolve({})),
          formData: mock(() => Promise.resolve(new FormData())),
        } as unknown as import("bun").BunRequest,
        {
          requestIP: mock(() => ({ address: "127.0.0.1" })),
        } as unknown as import("bun").Server<unknown>,
      );

      expect(response.status).toBe(HttpStatus.Code.NotFound);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("exits with 1 when the app cannot initialize", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);
      const initSpy = spyOn(App.prototype, "init").mockRejectedValue(new Error("invalid configuration"));

      await new App(createMockConfig()).run();

      expect(exitSpy).toHaveBeenCalledWith(1);

      initSpy.mockRestore();
      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("announces the server under its own hostname, and 0.0.0.0 as localhost", async () => {
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);
      const banners: string[] = [];
      const writeSpy = spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
        banners.push(String(chunk));
        return true;
      }) as never);
      const serveSpy = spyOn(Bun, "serve");

      for (const hostname of ["api.example.com", "0.0.0.0"]) {
        serveSpy.mockReturnValue({ ...fakeServer, hostname } as unknown as ReturnType<typeof Bun.serve>);
        await new App(createMockConfig()).run();
      }

      writeSpy.mockRestore();
      serveSpy.mockRestore();
      exitSpy.mockRestore();

      const output = banners.join("");
      expect(output).toContain("http://api.example.com:3000");
      expect(output).toContain("http://localhost:3000");
      expect(output).not.toContain("0.0.0.0");
    });

    test("stops verifying TLS certificates on local, so a proxied machine can boot", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      Bun.env.APP_ENV = "local";
      delete Bun.env.NODE_TLS_REJECT_UNAUTHORIZED;

      await new App(createMockConfig()).run();

      expect(Bun.env.NODE_TLS_REJECT_UNAUTHORIZED as string | undefined).toBe("0");

      delete Bun.env.NODE_TLS_REJECT_UNAUTHORIZED;
      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("leaves TLS verification alone outside local", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      Bun.env.APP_ENV = "production";
      delete Bun.env.NODE_TLS_REJECT_UNAUTHORIZED;

      await new App(createMockConfig()).run();

      expect(Bun.env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("runs the CORS middleware before one that rejects the request", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue(fakeServer as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const order: string[] = [];

      class OrderedCorsMiddleware {
        handler = mock((context: import("@talosjs/controller").ContextType) => {
          order.push("cors");

          return Promise.resolve(context);
        });
      }
      container.add(OrderedCorsMiddleware);

      class OrderedAuthMiddleware {
        handler = mock(() => {
          order.push("auth");

          return Promise.reject(new Error("Authentication required"));
        });
      }
      container.add(OrderedAuthMiddleware);

      class OrderedController {
        index = mock(() => new HttpResponse().json({ ok: true }));
      }
      container.add(OrderedController);

      router.addRoute({
        name: "ordered.read",
        path: "/ordered",
        method: "GET",
        version: 1,
        description: "Ordering probe",
        controller: OrderedController,
      } as unknown as Parameters<typeof router.addRoute>[0]);

      const app = new App(
        createMockConfig({
          cors: OrderedCorsMiddleware as unknown as AppConfigType["cors"],
          middlewares: [OrderedAuthMiddleware] as unknown as AppConfigType["middlewares"],
        }),
      );

      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as {
        routes: Record<
          string,
          Record<string, (req: import("bun").BunRequest, server: import("bun").Server<unknown>) => Promise<Response>>
        >;
      };

      const handler = Object.entries(serveOptions.routes).find(([path]) => path.endsWith("/ordered"))?.[1]?.GET;

      await handler?.(
        {
          cookies: { get: mock(() => null), set: mock(() => {}) },
          headers: new Headers(),
          method: "GET",
          url: "http://localhost/v1/ordered",
          params: {},
          json: mock(() => Promise.resolve({})),
          formData: mock(() => Promise.resolve(new FormData())),
        } as unknown as import("bun").BunRequest,
        { requestIP: mock(() => ({ address: "127.0.0.1" })) } as unknown as import("bun").Server<unknown>,
      );

      expect(order).toEqual(["cors", "auth"]);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("wires websocket message and close handlers into the served app", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue({
        ...fakeServer,
        publish: mock(() => {}),
      } as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const app = new App(createMockConfig());
      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as {
        websocket: {
          message: (ws: import("bun").ServerWebSocket<{ id: string }>, message: string) => Promise<void>;
          close: (ws: import("bun").ServerWebSocket<{ id: string }>) => Promise<void>;
        };
      };

      const closeMock = mock(() => {});
      await serveOptions.websocket.message(
        {
          data: { id: "missing-socket-state" },
          close: closeMock,
        } as unknown as import("bun").ServerWebSocket<{ id: string }>,
        JSON.stringify({ payload: {}, queries: {}, lang: {} }),
      );

      expect(closeMock).toHaveBeenCalledWith(1011, "Connection state not found");

      container.addConstant("socket-close-id", { connected: true });
      await serveOptions.websocket.close({
        data: { id: "socket-close-id" },
      } as unknown as import("bun").ServerWebSocket<{ id: string }>);

      expect(container.hasConstant("socket-close-id")).toBe(false);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("defaults perMessageDeflate to true when no websocket config is provided", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue({
        ...fakeServer,
        publish: mock(() => {}),
      } as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const app = new App(createMockConfig());
      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as {
        websocket: { perMessageDeflate: boolean };
      };

      expect(serveOptions.websocket.perMessageDeflate).toBe(true);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("passes websocket config options through to Bun.serve", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue({
        ...fakeServer,
        publish: mock(() => {}),
      } as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const app = new App(
        createMockConfig({
          websocket: {
            idleTimeout: 60,
            maxPayloadLength: 1024,
            backpressureLimit: 2048,
            closeOnBackpressureLimit: true,
            publishToSelf: true,
            sendPings: false,
            perMessageDeflate: false,
          },
        }),
      );
      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as {
        websocket: {
          idleTimeout: number;
          maxPayloadLength: number;
          backpressureLimit: number;
          closeOnBackpressureLimit: boolean;
          publishToSelf: boolean;
          sendPings: boolean;
          perMessageDeflate: boolean;
        };
      };

      expect(serveOptions.websocket).toMatchObject({
        idleTimeout: 60,
        maxPayloadLength: 1024,
        backpressureLimit: 2048,
        closeOnBackpressureLimit: true,
        publishToSelf: true,
        sendPings: false,
        perMessageDeflate: false,
      });

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("passes server config options through to Bun.serve", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue({
        ...fakeServer,
        publish: mock(() => {}),
      } as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const server = {
        maxRequestBodySize: 512 * 1024 * 1024,
        idleTimeout: 30,
        http1: true,
        http2: true,
        http3: false,
        reusePort: true,
        ipv6Only: false,
        id: "app",
      };
      const app = new App(createMockConfig({ server }));
      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as object;

      expect(serveOptions).toMatchObject(server);

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });

    test("leaves maxRequestBodySize to Bun's default when not configured", async () => {
      const serveSpy = spyOn(Bun, "serve").mockReturnValue({
        ...fakeServer,
        publish: mock(() => {}),
      } as unknown as ReturnType<typeof Bun.serve>);
      const exitSpy = spyOn(process, "exit").mockImplementation((() => undefined) as never);

      const app = new App(createMockConfig());
      await app.run();

      const serveOptions = (serveSpy.mock.calls as unknown[][])[0]?.[0] as object;

      expect(serveOptions).not.toHaveProperty("maxRequestBodySize");

      serveSpy.mockRestore();
      exitSpy.mockRestore();
    });
  });
});
