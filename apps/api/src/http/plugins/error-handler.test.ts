import { describe, expect, it, vi } from "vitest";
import { Elysia } from "elysia";

import { UnauthorizedError } from "../errors/unauthorized.ts";
import { RepositoryError } from "../../database/errors/repository.ts";
import { errorHandlerPlugin } from "./error-handler.ts";

describe("errorHandlerPlugin", () => {
  it("handles Elysia NOT_FOUND (404)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const app = new Elysia().use(errorHandlerPlugin).get("/test", () => "ok");

    const res = await app.handle(new Request("http://localhost/missing-route"));
    const body = (await res.json()) as {
      error: { code: string; message: string };
    };

    expect(res.status).toBe(404);
    expect(body).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "The requested resource was not found.",
      },
    });
    expect(consoleSpy).not.toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it("handles Elysia PARSE error (400)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const app = new Elysia()
      .use(errorHandlerPlugin)
      .post("/test", ({ body }) => body);

    const res = await app.handle(
      new Request("http://localhost/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{invalid-json",
      }),
    );
    const body = (await res.json()) as {
      error: { code: string; message: string };
    };

    expect(res.status).toBe(400);
    expect(body).toEqual({
      error: {
        code: "PARSE_ERROR",
        message: "The request body could not be parsed.",
      },
    });
    expect(consoleSpy).not.toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it("handles HttpError (UnauthorizedError -> 401)", async () => {
    const app = new Elysia().use(errorHandlerPlugin).get("/test", () => {
      throw new UnauthorizedError({ message: "Authentication required" });
    });

    const res = await app.handle(new Request("http://localhost/test"));
    const body = (await res.json()) as {
      error: { code: string; message: string; details?: unknown };
    };

    expect(res.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
    expect(body.error.message).toBe("Authentication required");
  });

  it("handles InfraError (RepositoryError -> 500)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const app = new Elysia().use(errorHandlerPlugin).get("/test", () => {
      throw new RepositoryError(
        "find",
        "orders",
        new Error("DB connection failed"),
      );
    });

    const res = await app.handle(new Request("http://localhost/test"));
    const body = (await res.json()) as {
      error: { code: string; message: string };
    };

    expect(res.status).toBe(500);
    expect(body.error.code).toBe("REPOSITORY_ERROR");
    expect(body.error.message).toBe("The request could not be completed.");
    expect(body.error).not.toHaveProperty("details");
    expect(JSON.stringify(body)).not.toContain("DB connection failed");
    expect(consoleSpy).toHaveBeenCalledWith(
      "Repository operation failed",
      expect.any(Object),
    );

    consoleSpy.mockRestore();
  });

  it("handles unexpected non-AppError (500)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const app = new Elysia().use(errorHandlerPlugin).get("/test", () => {
      throw new Error("Unexpected crash");
    });

    const res = await app.handle(new Request("http://localhost/test"));
    const body = (await res.json()) as {
      error: { code: string; message: string };
    };

    expect(res.status).toBe(500);
    expect(body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(consoleSpy).toHaveBeenCalledWith(
      "Unhandled API error",
      expect.any(Error),
    );

    consoleSpy.mockRestore();
  });
});
