import { dirname, join } from "node:path";

import { AppEnv, Environment, type IAppEnv, loadEnv } from "@talosjs/app-env";
import { container } from "@talosjs/container";
import type { ICron } from "@talosjs/cron";
import { Exception, type IException } from "@talosjs/exception";
import { HttpStatus } from "@talosjs/http-status";
import { type ILogger, type LogDataType, TerminalLogger } from "@talosjs/logger";
import type { IMailer } from "@talosjs/mailer";
import type { MiddlewareClassType, SocketMiddlewareClassType } from "@talosjs/middleware";
import { generateRolesTypes, type IRolesConfig, validateConfig } from "@talosjs/role";
import { router } from "@talosjs/routing";
import type { ScalarType } from "@talosjs/types";
import { trim } from "@talosjs/utils/trim";
import { AssertAppEnv } from "@talosjs/validation/constraints/AssertAppEnv";
import { AssertHostname } from "@talosjs/validation/constraints/AssertHostname";
import { AssertPort } from "@talosjs/validation/constraints/AssertPort";
import type { BunRequest, Server, ServerWebSocket } from "bun";

import { logger as loggerFunc } from "./logger";
import { formatSocketRoutes, socketRouteHandler } from "./socketRouteUtils";
import type { AppConfigType, IAppEventStart, IAppEventStop } from "./types";
import type { HttpRouteHandlerType } from "./utils";
import {
  buildHttpContext,
  formatHttpRoutes,
  logRequest,
  logServerStart,
  type RouteInfoType,
  runMiddlewares,
} from "./utils";

export class App {
  constructor(private readonly config: AppConfigType) {}

  // Every service below reads its configuration from AppEnv while it is constructed
  // (e.g. RedisCache needs CACHE_REDIS_URL), so this must never run before the
  // environment files have been layered onto Bun.env.
  private registerServices(): void {
    const { loggers, cronJobs, cache, rateLimiter, mailer, onException, onStart, onStop } = this.config;

    loggers.forEach((log) => {
      if (!container.has(log)) {
        container.add(log);
      }
      const logger = container.get<ILogger<Record<string, ScalarType>> | ILogger<LogDataType>>(log);
      logger.init();
    });
    container.addConstant("logger", loggerFunc(loggers, container));

    if (onException) {
      if (!container.has(onException)) {
        container.add(onException);
      }
      container.addConstant("exception.logger", container.get(onException));
    }

    if (onStart) {
      if (!container.has(onStart)) {
        container.add(onStart);
      }
      container.addConstant("app.event.start", container.get(onStart));
    }

    if (onStop) {
      if (!container.has(onStop)) {
        container.add(onStop);
      }
      container.addConstant("app.event.stop", container.get(onStop));
    }

    if (cache) {
      if (!container.has(cache)) {
        container.add(cache);
      }
      container.addConstant("cache", container.get(cache));
    }

    if (rateLimiter) {
      if (!container.has(rateLimiter)) {
        container.add(rateLimiter);
      }
      container.addConstant("rateLimiter", container.get(rateLimiter));
    }

    if (mailer) {
      if (!container.has(mailer)) {
        container.add(mailer);
      }
      // Resolved on each send rather than here, so a provider that throws while being built
      // rejects that send instead of every injection of the "mailer" token.
      container.addConstant<IMailer>("mailer", {
        send: async (config) => {
          await container.get<IMailer>(mailer).send(config);
        },
      });
    }

    cronJobs?.forEach((cronJob) => {
      if (!container.has(cronJob)) {
        container.add(cronJob);
      }
    });
  }

  public async init(): Promise<App> {
    if (!container.has(AppEnv)) {
      container.add(AppEnv);
    }

    const env = container.get<IAppEnv>(AppEnv);

    const appEnvValidator = new AssertAppEnv();
    const appEnvResult = appEnvValidator.validate(env.APP_ENV);
    if (!appEnvResult.isValid) {
      throw new Exception(
        `Invalid APP_ENV "${env.APP_ENV}": set the APP_ENV environment variable to one of local, development, staging, testing, test, qa, uat, integration, preview, demo, sandbox, beta, canary, hotfix, or production`,
        {
          key: "INVALID_APP_ENV",
          status: HttpStatus.Code.InternalServerError,
          data: { appEnv: env.APP_ENV },
        },
      );
    }

    const portValidator = new AssertPort();
    const portResult = portValidator.validate(env.PORT);
    if (!portResult.isValid) {
      throw new Exception(
        `Invalid PORT "${env.PORT}": set the PORT environment variable to a number between 1 and 65535`,
        {
          key: "INVALID_PORT",
          status: HttpStatus.Code.InternalServerError,
          data: { port: env.PORT },
        },
      );
    }

    const hostnameValidator = new AssertHostname();
    const hostnameResult = hostnameValidator.validate(env.HOST_NAME);
    if (!hostnameResult.isValid) {
      throw new Exception(
        `Invalid HOST_NAME "${env.HOST_NAME}": set the HOST_NAME environment variable to a valid hostname or IP address`,
        {
          key: "INVALID_HOST_NAME",
          status: HttpStatus.Code.InternalServerError,
          data: { hostname: env.HOST_NAME },
        },
      );
    }

    this.registerServices();

    // Prefer the project root roles.yml, falling back to the running module's own roles.yml.
    // Bun.main is modules/<module-name>/src/index.ts, so the module root is two levels up.
    const moduleRoot = dirname(dirname(Bun.main));
    const rolesDirs = [process.cwd(), moduleRoot];
    const candidates = await Promise.all(
      rolesDirs.map(async (rolesDir) => {
        const rolesFile = Bun.file(join(rolesDir, "roles.yml"));
        return (await rolesFile.exists()) ? { rolesDir, content: await rolesFile.text() } : undefined;
      }),
    );
    const candidate = candidates.find((item) => item !== undefined);
    if (candidate) {
      const rolesConfig = Bun.YAML.parse(candidate.content) as IRolesConfig;
      validateConfig(rolesConfig);
      container.addConstant("app.roles", rolesConfig);

      // Generated types are only useful at development time, and writing into the
      // source tree at boot fails on read-only filesystems in production containers
      if (env.isLocal) {
        await this.writeRolesTypes(join(candidate.rolesDir, "roles.types.ts"), generateRolesTypes(rolesConfig));
      }
    }

    return this;
  }

  public async run(): Promise<App> {
    await this.loadEnvironment();
    this.relaxLocalTls();

    const logger = new TerminalLogger();

    try {
      await this.init();
    } catch (error: unknown) {
      logger.error(error as IException);
      process.exit(1);
    }

    const env = container.get<IAppEnv>(AppEnv);
    const { middlewares = [], routing } = this.config;
    const server = this.createServer(env, middlewares as MiddlewareClassType[], trim(routing.prefix, "/"));

    await this.handleStart(server);
    this.registerStop(server, logger);

    logServerStart(this.buildServerStartInfo(server, env));
    this.startCronJobs();

    return this;
  }

  /**
   * A corporate TLS proxy re-signs outbound HTTPS with a root Bun does not
   * carry, so behind one every call an app makes — to an identity provider, a
   * payment gateway — fails to verify and surfaces as a 500 the developer
   * cannot place. Trusting the proxy properly is the machine's job, through
   * `NODE_EXTRA_CA_CERTS`, and staying unset should not stop an app from
   * booting locally.
   *
   * Nothing outside `local` is touched, and this runs after the environment is
   * loaded, so a deployed app cannot reach it whatever its shell holds.
   */
  /**
   * Rewrites roles.types.ts only when its content changed, so a restart leaves the git tree clean. The file
   * is a development aid: when it cannot be written (a read-only image, a non-root user), boot goes on
   * with a warning instead of failing.
   */
  private async writeRolesTypes(path: string, content: string): Promise<void> {
    try {
      const file = Bun.file(path);

      if ((await file.exists()) && (await file.text()) === content) {
        return;
      }

      await Bun.write(path, content);
    } catch (error: unknown) {
      new TerminalLogger().warn(
        `Could not write ${path}, the role types were not regenerated: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private relaxLocalTls(): void {
    if (Bun.env.APP_ENV !== Environment.LOCAL) {
      return;
    }

    Bun.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  }

  private async loadEnvironment(): Promise<void> {
    // Bun.main is modules/<module-name>/src/index.ts, so the module root is two levels up.
    // Load the project root .env.yml as the shared base, then overlay the module's own
    // .env.yml so its specific values (e.g. its distinct PORT) take precedence.
    const moduleRoot = dirname(dirname(Bun.main));
    const cwd = process.cwd();
    await loadEnv([join(cwd, ".env.yml"), join(moduleRoot, ".env.yml")]);
  }

  /**
   * CORS goes first so its headers are already on the response when a later
   * middleware throws. A rejected request still has to be readable by the
   * browser that sent it — with CORS last, an authentication failure reached
   * the client as an opaque network error instead of the 401 it was, and the
   * real status was invisible from the devtools console.
   */
  private buildMiddlewares(middlewares: MiddlewareClassType[]): MiddlewareClassType[] {
    const allMiddlewares = this.config.cors
      ? [this.config.cors, ...(middlewares as MiddlewareClassType[])]
      : (middlewares as MiddlewareClassType[]);

    return allMiddlewares;
  }

  private createServer(env: IAppEnv, middlewares: MiddlewareClassType[], prefix: string): Server<unknown> {
    let server!: Server<unknown>;
    server = Bun.serve({
      port: env.PORT,
      hostname: env.HOST_NAME,
      development: env.isLocal,
      ...this.config.server,
      routes: this.buildRoutes(prefix, middlewares),
      websocket: this.buildWebsocketHandlers(() => server, middlewares),
    });

    return server;
  }

  private buildRoutes(prefix: string, middlewares: MiddlewareClassType[]) {
    const allMiddlewares = this.buildMiddlewares(middlewares);

    return {
      ...formatHttpRoutes(router.getHttpRoutes(), allMiddlewares, prefix),
      ...formatSocketRoutes(router.getSocketRoutes(), prefix),
      "/*": this.createNotFoundHandler(),
    };
  }

  private createNotFoundHandler(): HttpRouteHandlerType {
    return async (req: BunRequest, server: Server<unknown>) => {
      const context = await this.buildNotFoundContext(req, server);
      logRequest(context);
      return context.response.get(context.env.APP_ENV);
    };
  }

  private async buildNotFoundContext(req: BunRequest, server: Server<unknown>) {
    const url = new URL(req.url);
    const route = {
      name: "",
      path: url.pathname as `/${string}`,
      method: req.method as RouteInfoType["method"],
      version: 0,
      description: "Not Found",
    };
    let context = await buildHttpContext({ req, server, route });
    context.response.notFound("Not Found");

    if (!this.config.cors) {
      return context;
    }

    context = await runMiddlewares(context, [this.config.cors]);
    return context;
  }

  private buildWebsocketHandlers(getServer: () => Server<unknown>, middlewares: MiddlewareClassType[]) {
    return {
      perMessageDeflate: true,
      ...this.config.websocket,
      message: async (ws: ServerWebSocket<{ id: string }>, message: string) => {
        await socketRouteHandler({
          message,
          ws,
          server: getServer() as Server<{ id: string }>,
          middlewares: middlewares as unknown as SocketMiddlewareClassType[],
        });
      },
      close: (ws: ServerWebSocket<{ id: string }>) => {
        container.removeConstant(ws.data.id);
      },
    };
  }

  private async handleStart(server: Server<unknown>): Promise<void> {
    if (!this.config.onStart) {
      return;
    }

    const appEventStart = container.getConstant<IAppEventStart>("app.event.start");
    await appEventStart.handle(server);
  }

  /**
   * Listeners are registered with `once`, so a second signal while `onStop` is
   * still running falls back to Bun's default handling and kills the process.
   */
  private registerStop(server: Server<unknown>, logger: TerminalLogger): void {
    if (!this.config.onStop) {
      return;
    }

    const appEventStop = container.getConstant<IAppEventStop>("app.event.stop");
    const stop = async (): Promise<void> => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);

      try {
        await appEventStop.handle(server);
        process.exit(0);
      } catch (error: unknown) {
        logger.error(error as IException);
        process.exit(1);
      }
    };

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }

  private buildServerStartInfo(server: Server<unknown>, env: IAppEnv) {
    const hostname = this.normalizeHostname(server.hostname || env.HOST_NAME);

    return {
      baseUrl: `${server.protocol}://${hostname}:${server.port}`,
      appEnv: env.APP_ENV,
      port: server.port ?? env.PORT,
      isLocal: env.isLocal,
    };
  }

  private normalizeHostname(hostname: string): string {
    if (hostname === "0.0.0.0") {
      return "localhost";
    }

    return hostname;
  }

  private startCronJobs(): void {
    this.config.cronJobs?.forEach((cronJob) => {
      const cron = container.get<ICron>(cronJob);
      cron.start();
    });
  }
}
