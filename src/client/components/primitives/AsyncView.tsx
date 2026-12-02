import { useEffect, useState } from "preact/hooks";
import type { ComponentType } from "preact";
import { SkeletonCard } from "./Skeleton";

type AnyComponent = ComponentType<Record<string, unknown>>;
type ModuleShape = Record<string, unknown>;

const moduleCache = new Map<string, Promise<ModuleShape>>();

function loadModule(key: string, loader: () => Promise<ModuleShape>): Promise<ModuleShape> {
  let pending = moduleCache.get(key);
  if (!pending) {
    pending = loader().catch((error) => {
      moduleCache.delete(key);
      throw error;
    });
    moduleCache.set(key, pending);
  }
  return pending;
}

function resolveComponent(module: ModuleShape, exportName: string): AnyComponent | null {
  const candidate = module[exportName];
  return typeof candidate === "function" ? candidate as AnyComponent : null;
}

/**
 * 路由级异步视图：首屏只保留当前页面需要的模块，其他一级 Tab 按需下载。
 * 加载失败时保持骨架，下一次重新挂载会重新尝试。
 */
export function createAsyncView(
  key: string,
  loader: () => Promise<ModuleShape>,
  exportName: string,
) {
  return function AsyncView() {
    const [View, setView] = useState<AnyComponent | null>(null);

    useEffect(() => {
      let active = true;
      loadModule(key, loader)
        .then((module) => {
          if (!active) {
            return;
          }
          const component = resolveComponent(module, exportName);
          if (component) {
            setView(() => component);
          }
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, []);

    if (!View) {
      return (
        <div class="view-container" aria-busy="true">
          <SkeletonCard lines={5} />
        </div>
      );
    }
    return <View />;
  };
}

/**
 * 全局浮层异步壳：仅在第一次打开时下载对应组件，之后保持挂载以保留退场动画。
 */
export function createAsyncSheet(
  key: string,
  loader: () => Promise<ModuleShape>,
  exportName: string,
) {
  return function AsyncSheet({ active = false }: { active?: boolean }) {
    const [Sheet, setSheet] = useState<AnyComponent | null>(null);

    useEffect(() => {
      if (!active || Sheet) {
        return undefined;
      }
      let cancelled = false;
      loadModule(key, loader)
        .then((module) => {
          if (cancelled) {
            return;
          }
          const component = resolveComponent(module, exportName);
          if (component) {
            setSheet(() => component);
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [active, Sheet]);

    return Sheet ? <Sheet /> : null;
  };
}
