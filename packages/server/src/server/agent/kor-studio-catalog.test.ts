import { describe, expect, it } from "vitest";
import { studioCatalog } from "./kor-studio-catalog.js";

const omni = { id: "x", label: "Lab", kind: "omniroute", api: "chat" };
const direct = { ...omni, kind: "openai" };

describe("studioCatalog", () => {
  it("does not grant operations by name, vision input alone on a specialty model, or a denied key", () => {
    expect(
      studioCatalog(omni, [
        { id: "codex/gpt-image-2" },
        { id: "routerai/whisper", type: "audio" },
        { id: "google/imagen", supported_in_api: false, type: "image" },
        { id: "gpt-x", capabilities: { tool_calling: true } },
        { id: "../bad id", type: "video" },
      ]),
    ).toEqual([]);
    const [image] = studioCatalog(omni, [
      {
        id: "aihorde/vision",
        type: "image",
        input_modalities: ["text", "image"],
        output_modalities: ["image"],
      },
    ]);
    expect(image.operation).toBe("image");
  });

  it("distinguishes hosted ChatGPT tools and dedicated Codex engines from API billing", () => {
    const models = studioCatalog(omni, [
      { id: "codex/gpt-6.1-sol-image", type: "image", owned_by: "codex" },
      { id: "codex/gpt-image-2", type: "image", owned_by: "codex" },
      { id: "antigravity/gemini-3.1-flash-image", type: "image", owned_by: "antigravity" },
      {
        id: "routerai/google/gemini-3-pro-image",
        supported_endpoints: ["chat", "images"],
        input_modalities: ["image", "text"],
      },
    ]);
    const generated = models.filter((m) => m.operation === "image");
    expect(generated.map((m) => m.route)).toEqual(Array(4).fill("images/generations"));
    expect(generated[0].detail).toContain("gpt-image-2-codex");
    expect(generated[1].detail).not.toContain("image_generation");
    expect(generated[2].detail).toContain("Antigravity");
    expect(generated[3].detail).toContain("API");
    expect(
      models.filter((m) => m.operation === "image-edit" && m.route === "images/edits"),
    ).toHaveLength(4);
    expect(
      studioCatalog(direct, [{ id: "codex/gpt-image-2", type: "image" }])[0].detail,
    ).not.toContain("ChatGPT");
  });

  it("preserves exact IDs and explicit endpoint policy, dropping duplicate records and unsafe metadata", () => {
    const row = {
      id: "routerai/team/a",
      name: "A",
      type: "video",
      supported_endpoints: ["videos"],
      api_format: "images-generations",
      apiKey: "no-export",
      url: "https://private.invalid",
      pricing: { input: 2, output: 3 },
    };
    const models = studioCatalog(omni, [row, row]);
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      model: row.id,
      operation: "video",
      route: "videos",
      source: "Lab",
      connectionId: "x",
      verified: true,
    });
    expect(models[0].price).toContain("USD");
    expect(JSON.stringify(models)).not.toMatch(/no-export|private.invalid/);
  });

  it("maps specialty operations without converting native decisions into chats", () => {
    const rows = ["embedding", "rerank", "decisions", "music", "3d", "ocr"].map((type) => ({
      id: type,
      type,
    }));
    expect(
      studioCatalog(omni, [
        ...rows,
        { id: "a", type: "audio", subtype: "speech" },
        { id: "b", type: "audio", subtype: "transcription" },
      ]).map((m) => m.route),
    ).toEqual([
      "embeddings",
      "rerank",
      "decisions",
      "music",
      "3d/generations",
      "ocr",
      "audio/speech",
      "audio/transcriptions",
    ]);
    expect(
      studioCatalog(omni, [{ id: "s", type: "decisions", api_format: "systemone" }]).some(
        (m) => m.verified,
      ),
    ).toBe(false);
  });

  it("uses the declared chat transport only for explicit capabilities", () => {
    const row = {
      id: "provider/eye",
      capabilities: { vision: true, structured_output: true },
      supported_endpoints: ["responses"],
    };
    expect(studioCatalog(omni, [row]).map((m) => [m.operation, m.route])).toEqual([
      ["vision", "responses"],
      ["decision", "responses"],
    ]);
    expect(
      studioCatalog({ ...direct, kind: "anthropic", api: "messages" }, [
        { id: "eye", input_modalities: ["image", "text"], output_modalities: ["text"] },
      ])[0].route,
    ).toBe("messages");
    expect(
      studioCatalog(direct, [
        { id: "text", capabilities: { vision: false }, input_modalities: ["image"] },
      ]),
    ).toEqual([]);
  });
});
it("preserves spaces in model IDs and excludes unsupported transports", () => {
  const rows = studioCatalog(omni, [
    { id: "aihorde/AAM XL", type: "image", input_modalities: ["text", "image"] },
    { id: "x/search", supported_endpoints: ["search"] },
    { id: "x/sound", type: "audio", api_format: "images-generations" },
    { id: "codex/only", type: "image", capabilities: { image_edit: false } },
    { id: "x/disabled", type: "image", supported_in_api: false },
  ]);
  expect(rows.map((m) => [m.model, m.operation, m.verified])).toEqual([
    ["aihorde/AAM XL", "image", true],
    ["x/search", "search", false],
    ["codex/only", "image", true],
  ]);
});
it("requires both a compatible OmniRoute submission path and local artifact download", () => {
  const rows = studioCatalog(omni, [
    { id: "routerai/team/video", type: "video" },
    { id: "veoaifree-web/veo", type: "video" },
    { id: "polza/video", type: "video" },
    { id: "polza/mesh", type: "3d" },
    { id: "routerai/team/mesh", type: "3d" },
  ]);
  expect(rows.map((m) => m.verified)).toEqual([true, false, false, false, true]);
  expect(rows[2].detail).toContain("внешней ссылке");
  expect(studioCatalog(direct, [{ id: "studio/video", type: "video" }])[0].verified).toBe(true);
});
