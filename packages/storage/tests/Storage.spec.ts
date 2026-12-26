import { beforeEach, describe, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { S3File, S3Options } from "bun";

import { Storage } from "@/Storage";

// Mock S3File for testing
class MockS3File {
  private content: string | ArrayBuffer | null = null;

  async write(data: string | ArrayBuffer | SharedArrayBuffer | Blob | Response): Promise<number> {
    if (typeof data === "string") {
      this.content = data;
      return data.length;
    }
    if (data instanceof ArrayBuffer || data instanceof SharedArrayBuffer) {
      this.content = data instanceof SharedArrayBuffer ? new ArrayBuffer(data.byteLength) : data;
      return data.byteLength;
    }
    if (data instanceof Response) {
      const buffer = await data.arrayBuffer();
      this.content = buffer;
      return buffer.byteLength;
    }
    if (data instanceof Blob) {
      const buffer = await data.arrayBuffer();
      this.content = buffer;
      return buffer.byteLength;
    }
    return 0;
  }

  async json<T>(): Promise<T> {
    if (typeof this.content === "string") {
      return JSON.parse(this.content) as T;
    }
    throw new Error("Cannot parse non-string content as JSON");
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.content instanceof ArrayBuffer) {
      return this.content;
    }
    if (typeof this.content === "string") {
      return new TextEncoder().encode(this.content).buffer as ArrayBuffer;
    }
    return new ArrayBuffer(0);
  }

  stream(): ReadableStream {
    const content = this.content;
    return new ReadableStream({
      start(controller) {
        if (typeof content === "string") {
          controller.enqueue(new TextEncoder().encode(content));
        } else if (content instanceof ArrayBuffer) {
          controller.enqueue(new Uint8Array(content));
        }
        controller.close();
      },
    });
  }
}

// Mock S3Client for testing
class MockS3Client {
  private files: Map<string, MockS3File> = new Map();
  private existsMap: Map<string, boolean> = new Map();
  private statMap: Map<string, number> = new Map();
  private deletedKeys: Set<string> = new Set();
  private listResult: { contents?: Array<{ key: string }> } = { contents: [] };

  setListResult(keys: string[]): void {
    this.listResult = {
      contents: keys.map((key) => ({ key })),
    };
  }

  setExists(key: string, exists: boolean): void {
    this.existsMap.set(key, exists);
  }

  setStat(key: string, size: number): void {
    this.statMap.set(key, size);
  }

  async stat(key: string): Promise<{ size: number }> {
    const size = this.statMap.get(key);

    if (size === undefined) {
      throw new Error(`NoSuchKey: ${key}`);
    }

    return { size };
  }

  async list(): Promise<{ contents?: Array<{ key: string }> }> {
    return this.listResult;
  }

  async exists(key: string): Promise<boolean> {
    return this.existsMap.get(key) ?? false;
  }

  async delete(key: string): Promise<void> {
    this.deletedKeys.add(key);
    this.existsMap.set(key, false);
  }

  file(key: string): MockS3File {
    if (!this.files.has(key)) {
      this.files.set(key, new MockS3File());
    }
    return this.files.get(key) as MockS3File;
  }

  getDeletedKeys(): string[] {
    return Array.from(this.deletedKeys);
  }
}

// Concrete implementation for testing
class TestStorage extends Storage {
  protected bucket = "test-bucket";
  private mockClient: MockS3Client;

  constructor() {
    super();
    this.mockClient = new MockS3Client();
  }

  public getOptions(): S3Options {
    return {
      accessKeyId: "test-key",
      secretAccessKey: "test-secret",
      endpoint: "https://test.endpoint.com",
      bucket: this.bucket,
      region: "us-east-1",
    };
  }

  public getMockClient(): MockS3Client {
    return this.mockClient;
  }

  public getBucketName(): string {
    return this.bucket;
  }

  // Override getClient to return our mock
  protected override getClient(): Bun.S3Client {
    return this.mockClient as unknown as Bun.S3Client;
  }

  // Override getS3File to return our mock
  protected override getS3File(path: string): S3File {
    return this.mockClient.file(path) as unknown as S3File;
  }
}

class NativeClientStorage extends Storage {
  protected bucket = "native-bucket";
  private readonly nativeMockClient = new MockS3Client();

  public getOptions(): S3Options {
    return {
      accessKeyId: "native-key",
      secretAccessKey: "native-secret",
      endpoint: "https://native.endpoint.test",
      bucket: this.bucket,
      region: "us-east-1",
    };
  }

  protected override createClient(): Bun.S3Client {
    return this.nativeMockClient as unknown as Bun.S3Client;
  }

  public getNativeMockClient(): MockS3Client {
    return this.nativeMockClient;
  }
}

class RealClientStorage extends Storage {
  protected bucket = "real-bucket";

  public getOptions(): S3Options {
    return {
      accessKeyId: "real-key",
      secretAccessKey: "real-secret",
      endpoint: "https://storage.example.com",
      bucket: this.bucket,
      region: "us-east-1",
    };
  }

  public createRealClient(): Bun.S3Client {
    return super.createClient();
  }
}

const storageTmpDir = join(process.cwd(), "tests", "tmp", "storage-base");

const resetStorageTmpDir = async (): Promise<void> => {
  await rm(storageTmpDir, { force: true, recursive: true });
  await mkdir(storageTmpDir, { recursive: true });
};

describe("Storage", () => {
  let storage: TestStorage;
  let mockClient: MockS3Client;

  beforeEach(() => {
    storage = new TestStorage();
    mockClient = storage.getMockClient();
  });

  describe("getBucket", () => {
    test("should return the current bucket name", () => {
      const result = storage.getBucket();

      expect(result).toBe("test-bucket");
    });

    test("should return updated bucket after setBucket", () => {
      storage.setBucket("new-bucket");

      expect(storage.getBucket()).toBe("new-bucket");
    });
  });

  describe("setBucket", () => {
    test("should set bucket and return this for chaining", () => {
      const result = storage.setBucket("new-bucket");

      expect(result).toBe(storage);
    });

    test("should update bucket name", () => {
      storage.setBucket("updated-bucket");

      const options = storage.getOptions();
      expect(options.bucket).toBe("updated-bucket");
    });
  });

  describe("list", () => {
    test("should return empty array when no files exist", async () => {
      mockClient.setListResult([]);

      const result = await storage.list();

      expect(result).toEqual([]);
    });

    test("should return array of file keys", async () => {
      mockClient.setListResult(["file1.txt", "file2.txt", "folder/file3.txt"]);

      const result = await storage.list();

      expect(result).toEqual(["file1.txt", "file2.txt", "folder/file3.txt"]);
    });

    test("should handle list result with undefined contents", async () => {
      // Simulate a response with no contents property
      mockClient.setListResult([]);
      const originalList = mockClient.list.bind(mockClient);
      mockClient.list = async () => ({});

      const result = await storage.list();

      expect(result).toEqual([]);

      // Restore
      mockClient.list = originalList;
    });
  });

  describe("clearBucket", () => {
    test("should delete all files in bucket", async () => {
      mockClient.setListResult(["file1.txt", "file2.txt"]);

      await storage.clearBucket();

      const deletedKeys = mockClient.getDeletedKeys();
      expect(deletedKeys).toContain("file1.txt");
      expect(deletedKeys).toContain("file2.txt");
    });

    test("should return this for chaining", async () => {
      mockClient.setListResult([]);

      const result = await storage.clearBucket();

      expect(result).toBe(storage);
    });

    test("should handle empty bucket", async () => {
      mockClient.setListResult([]);

      const result = await storage.clearBucket();

      expect(result).toBe(storage);
      expect(mockClient.getDeletedKeys()).toHaveLength(0);
    });
  });

  describe("size", () => {
    test("should return the size the client reports for the object", async () => {
      mockClient.setStat("video.mp4", 20824500);

      expect(await storage.size("video.mp4")).toBe(20824500);
    });

    test("should return null when nothing is filed under the key", async () => {
      expect(await storage.size("missing.mp4")).toBeNull();
    });
  });

  describe("exists", () => {
    test("should return true when file exists", async () => {
      mockClient.setExists("existing-file.txt", true);

      const result = await storage.exists("existing-file.txt");

      expect(result).toBe(true);
    });

    test("should return false when file does not exist", async () => {
      mockClient.setExists("non-existing-file.txt", false);

      const result = await storage.exists("non-existing-file.txt");

      expect(result).toBe(false);
    });
  });

  describe("delete", () => {
    test("should delete file by key", async () => {
      await storage.delete("file-to-delete.txt");

      const deletedKeys = mockClient.getDeletedKeys();
      expect(deletedKeys).toContain("file-to-delete.txt");
    });
  });

  describe("put", () => {
    test("should write string content and return bytes written", async () => {
      const content = "Hello, World!";

      const result = await storage.put("test.txt", content);

      expect(result).toBe(content.length);
    });

    test("should write ArrayBuffer content", async () => {
      const content = new ArrayBuffer(10);

      const result = await storage.put("test.bin", content);

      expect(result).toBe(10);
    });

    test("should write ReadableStream content", async () => {
      const result = await storage.put("stream.txt", new Blob(["Hello, stream!"]).stream());

      expect(result).toBe(14);
    });

    test("should write Blob content", async () => {
      const content = new Blob(["Hello, Blob!"]);

      const result = await storage.put("test.txt", content);

      expect(result).toBe(12);
    });
  });

  describe("putFile", () => {
    test("should upload a local file through the shared put implementation", async () => {
      await resetStorageTmpDir();
      const localPath = join(storageTmpDir, "input.txt");
      await Bun.write(localPath, "Local file content");

      const bytesWritten = await storage.putFile("remote.txt", localPath);
      const savedContent = new TextDecoder().decode(await storage.getAsArrayBuffer("remote.txt"));

      expect(bytesWritten).toBe("Local file content".length);
      expect(savedContent).toBe("Local file content");
    });
  });

  describe("putDir", () => {
    test("uploads nested directories recursively and returns total bytes", async () => {
      await resetStorageTmpDir();
      const sourceDir = join(storageTmpDir, "source");

      await Bun.write(join(sourceDir, "root.txt"), "root");
      await Bun.write(join(sourceDir, "nested", "file.txt"), "nested");

      const bytesWritten = await storage.putDir("bucket", { path: sourceDir });

      expect(bytesWritten).toBe("root".length + "nested".length);
      expect(new TextDecoder().decode(await storage.getAsArrayBuffer("bucket/root.txt"))).toBe("root");
      expect(new TextDecoder().decode(await storage.getAsArrayBuffer("bucket/nested/file.txt"))).toBe("nested");
    });
  });

  describe("getAsJson", () => {
    test("should return parsed JSON content", async () => {
      const jsonData = { name: "test", value: 42 };
      const s3File = mockClient.file("data.json");
      await s3File.write(JSON.stringify(jsonData));

      const result = await storage.getAsJson<{ name: string; value: number }>("data.json");

      expect(result).toEqual(jsonData);
    });

    test("should handle nested JSON objects", async () => {
      const nestedData = {
        level1: {
          level2: {
            value: "deep",
          },
        },
        array: [1, 2, 3],
      };
      const s3File = mockClient.file("nested.json");
      await s3File.write(JSON.stringify(nestedData));

      const result = await storage.getAsJson<typeof nestedData>("nested.json");

      expect(result).toEqual(nestedData);
    });
  });

  describe("getAsArrayBuffer", () => {
    test("should return ArrayBuffer content", async () => {
      const originalData = new Uint8Array([1, 2, 3, 4, 5]);
      const s3File = mockClient.file("binary.bin");
      await s3File.write(originalData.buffer as ArrayBuffer);

      const result = await storage.getAsArrayBuffer("binary.bin");

      expect(result).toBeInstanceOf(ArrayBuffer);
      expect(result.byteLength).toBe(5);
    });

    test("should return ArrayBuffer from string content", async () => {
      const s3File = mockClient.file("text.txt");
      await s3File.write("Hello");

      const result = await storage.getAsArrayBuffer("text.txt");

      expect(result).toBeInstanceOf(ArrayBuffer);
    });
  });

  describe("getAsStream", () => {
    test("should return ReadableStream", async () => {
      const s3File = mockClient.file("stream.txt");
      await s3File.write("Stream content");

      const result = storage.getAsStream("stream.txt");

      expect(result).toBeInstanceOf(ReadableStream);
    });

    describe("getFile", () => {
      test("downloads the object content to the target directory", async () => {
        await resetStorageTmpDir();
        const outputDir = join(storageTmpDir, "downloads");
        const s3File = mockClient.file("folder/data.txt");
        await s3File.write("downloaded content");

        const bytesWritten = await storage.getFile("folder/data.txt", { outputDir });
        const savedContent = await Bun.file(join(outputDir, "data.txt")).text();

        expect(bytesWritten).toBe("downloaded content".length);
        expect(savedContent).toBe("downloaded content");
      });
    });

    describe("base client helpers", () => {
      test("lazily creates a Bun S3 client and reuses it for S3 file operations", async () => {
        const nativeStorage = new NativeClientStorage();
        const nativeMockClient = nativeStorage.getNativeMockClient();

        nativeMockClient.setListResult(["hello.txt"]);
        expect(await nativeStorage.list()).toEqual(["hello.txt"]);

        const bytesWritten = await nativeStorage.put("hello.txt", "hello world");
        expect(bytesWritten).toBe("hello world".length);
        expect(new TextDecoder().decode(await nativeStorage.getAsArrayBuffer("hello.txt"))).toBe("hello world");
      });

      test("creates a real Bun S3 client when requested", () => {
        const realStorage = new RealClientStorage();
        const client = realStorage.createRealClient();

        expect(client).toBeInstanceOf(Bun.S3Client);
      });
    });

    test("should be readable stream with content", async () => {
      const content = "Readable stream content";
      const s3File = mockClient.file("readable.txt");
      await s3File.write(content);

      const stream = storage.getAsStream("readable.txt");
      const reader = stream.getReader();
      const { value } = await reader.read();

      expect(value).toBeInstanceOf(Uint8Array);
      const decoded = new TextDecoder().decode(value);
      expect(decoded).toBe(content);
    });
  });

  describe("getOptions (abstract method)", () => {
    test("should return S3Options with required fields", () => {
      const options = storage.getOptions();

      expect(options).toHaveProperty("accessKeyId");
      expect(options).toHaveProperty("secretAccessKey");
      expect(options).toHaveProperty("endpoint");
      expect(options).toHaveProperty("bucket");
      expect(options).toHaveProperty("region");
    });

    test("should return correct test values", () => {
      const options = storage.getOptions();

      expect(options.accessKeyId).toBe("test-key");
      expect(options.secretAccessKey).toBe("test-secret");
      expect(options.endpoint).toBe("https://test.endpoint.com");
      expect(options.region).toBe("us-east-1");
    });
  });

  describe("method chaining", () => {
    test("should support chaining setBucket with operations", async () => {
      mockClient.setListResult(["file.txt"]);

      const result = storage.setBucket("chained-bucket");

      expect(result).toBe(storage);
      expect(storage.getBucketName()).toBe("chained-bucket");
    });

    test("should support chaining clearBucket", async () => {
      mockClient.setListResult([]);

      const result = await storage.clearBucket();

      expect(result).toBe(storage);
    });
  });

  describe("IStorage interface compliance", () => {
    test("should implement all IStorage methods", () => {
      expect(typeof storage.getBucket).toBe("function");
      expect(typeof storage.setBucket).toBe("function");
      expect(typeof storage.list).toBe("function");
      expect(typeof storage.clearBucket).toBe("function");
      expect(typeof storage.exists).toBe("function");
      expect(typeof storage.delete).toBe("function");
      expect(typeof storage.putFile).toBe("function");
      expect(typeof storage.putDir).toBe("function");
      expect(typeof storage.put).toBe("function");
      expect(typeof storage.getAsJson).toBe("function");
      expect(typeof storage.getAsArrayBuffer).toBe("function");
      expect(typeof storage.getAsStream).toBe("function");
    });
  });
});
