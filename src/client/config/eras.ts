import type { EraDefinition, EraId } from "../types";

export const ERA_ORDER: EraId[] = ["editorial", "romanova", "starlight", "sanctuary"];

export const ERAS: Record<EraId, EraDefinition> = {
  editorial: {
    id: "editorial",
    name: "奶油手账",
    englishName: "CREAM JOURNAL",
    tagline: "温润手账纸与炭墨柔彩",
    themeColor: "#FAF6F0",
    swatch: "#BF406C",
  },
  romanova: {
    id: "romanova",
    name: "樱粉漫画刊",
    englishName: "SAKURA MANGA",
    tagline: "草莓奶霜纸与日漫轻墨线",
    themeColor: "#FDF5F6",
    swatch: "#BE3866",
  },
  starlight: {
    id: "starlight",
    name: "雾面黑胶",
    englishName: "VELVET VINYL",
    tagline: "雾面深靛与柔粉薰衣草",
    themeColor: "#14151E",
    swatch: "#E87A9E",
  },
  sanctuary: {
    id: "sanctuary",
    name: "圣所星海",
    englishName: "SANCTUARY · JJ20",
    tagline: "圣所蓝晒与星海冰蓝",
    themeColor: "#0F1622",
    swatch: "#7EB6EC",
  },
};

export function isEraId(value: unknown): value is EraId {
  return typeof value === "string" && (ERA_ORDER as string[]).includes(value);
}
