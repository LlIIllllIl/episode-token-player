"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createVodApiService } = require("../src/server/services/dytt-service");

const UPSTREAM_ORIGIN = "https://api.example";
const API_BASE_URL = "https://caiji.dyttzyapi.com/api.php/provide/vod/";

// 采集 API 的两种调用要分开：ac=list 必须返回空列表，否则公开站分支根本不会
// 触发，测试就变成了在验证采集 API 自己。
function emptyListResponse(url) {
  return {
    body: JSON.stringify({ code: 1, page: 1, pagecount: 1, total: 0, list: [] }),
    finalUrl: url,
  };
}

function detailResponse(url, list) {
  return { body: JSON.stringify({ code: 1, list }), finalUrl: url };
}

function createService(fetchText, overrides = {}) {
  return createVodApiService({
    providerId: "dytt",
    providerName: "电影天堂",
    apiBaseUrl: API_BASE_URL,
    fetchText,
    searchRequestTimeoutMs: 1000,
    searchCacheTtlMs: 60000,
    detailRequestTimeoutMs: 1000,
    detailCacheTtlMs: 60000,
    detailStaleTtlMs: 0,
    publicSearchEnabled: true,
    publicSearchOrigin: "https://dyttzyw.com",
    publicSearchCacheTtlMs: 60000,
    ...overrides,
  });
}

test("DYTT API 无结果时通过公开站演员搜索提取 ID，并用 API 批量补全详情", async () => {
  const requests = [];
  const service = createService(async (url, options) => {
    requests.push({ url, options });
    const requestUrl = new URL(url);

    if (requestUrl.origin === "https://dyttzyw.com") {
      return {
        body: `
          <a href="/index.php/vod/detail/id/83819.html" class="group">
            <div class="overflow-hidden text-ellipsis group-hover:text-blue-500">演员命中影片</div>
          </a>
          <a href="https://evil.example/index.php/vod/detail/id/1.html">
            <div class="group-hover:text-blue-500">伪造结果</div>
          </a>
          <div>共1条数据,当前1/1页</div>
        `,
        finalUrl: url,
      };
    }

    if (requestUrl.searchParams.get("ac") === "detail") {
      return {
        body: JSON.stringify({
          code: 1,
          list: [{
            vod_id: 83819,
            vod_name: "演员命中影片",
            vod_pic: "https://img.example/actor.webp",
            vod_actor: "邱以太,刘育仁",
            vod_blurb: "演员搜索剧情简介",
            type_name: "台湾剧",
            vod_year: "2025",
            vod_play_from: "dyttm3u8",
            vod_play_url: "第1集$https://media.example/actor-1.m3u8",
          }],
        }),
        finalUrl: url,
      };
    }

    return {
      body: JSON.stringify({ code: 1, page: 1, pagecount: 1, total: 0, list: [] }),
      finalUrl: url,
    };
  });

  const result = await service.search("邱以太");

  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].title, "演员命中影片");
  assert.equal(result.results[0].actors, "邱以太,刘育仁");
  assert.equal(result.results[0].cover, "https://img.example/actor.webp");
  assert.equal(result.results[0].desc, "演员搜索剧情简介");
  assert.equal(result.results[0].meta, "台湾剧 / 2025");
  assert.equal(result.results[0].detailUrl, "/dytt/vod/83819.html");
  assert.equal(result.pagination.totalPages, 1);
  assert.equal(requests.length, 3);

  const publicRequest = requests[1];
  assert.equal(new URL(publicRequest.url).pathname, "/index.php/vod/search.html");
  assert.equal(new URL(publicRequest.url).searchParams.get("wd"), "邱以太");
  assert.equal(new URL(requests[2].url).searchParams.get("ids"), "83819");

  const detail = await service.getDetail(result.results[0].detailUrl);
  assert.equal(detail.sources[0].episodes[0].url, "https://media.example/actor-1.m3u8");
  assert.equal(requests.length, 3);
});

test("DYTT 公开演员搜索按需加载并缓存不同分页", async () => {
  const requests = [];
  const keyword = "刘德华";
  const service = createService(async (url) => {
    requests.push(url);
    const requestUrl = new URL(url);

    if (requestUrl.origin === "https://dyttzyw.com") {
      const pageMatch = decodeURIComponent(requestUrl.pathname).match(/\/page\/(\d+)\/wd\//);
      const page = pageMatch ? Number(pageMatch[1]) : 1;
      const anchors = Array.from({ length: 24 }, (_, index) => {
        const vodId = 70000 + (page * 100) + index;
        return `
          <a href="/index.php/vod/detail/id/${vodId}.html">
            <div class="group-hover:text-blue-500">演员影片第${page}页-${index + 1}</div>
          </a>
        `;
      }).join("");
      return {
        body: `
          ${anchors}
          <div>共72条数据,当前${page}/3页</div>
        `,
        finalUrl: url,
      };
    }

    if (requestUrl.searchParams.get("ac") === "detail") {
      const vodIds = requestUrl.searchParams.get("ids").split(",").map(Number);
      assert.ok(vodIds.length <= 20);
      return {
        body: JSON.stringify({
          code: 1,
          list: vodIds.map((vodId) => ({
            vod_id: vodId,
            vod_name: `演员影片第${Math.floor((vodId - 70000) / 100)}页-${((vodId - 70000) % 100) + 1}`,
            vod_actor: keyword,
          })),
        }),
        finalUrl: url,
      };
    }

    const page = Number(requestUrl.searchParams.get("pg") || 1);
    return {
      body: JSON.stringify({ code: 1, page, pagecount: page, total: 0, list: [] }),
      finalUrl: url,
    };
  });

  const first = await service.search(keyword);
  const second = await service.search(keyword, {
    page: 2,
    pageUrl: first.pagination.next.url,
  });
  const cachedSecond = await service.search(keyword, {
    page: 2,
    pageUrl: first.pagination.next.url,
  });

  assert.equal(first.results.length, 24);
  assert.equal(first.results[0].title, "演员影片第1页-1");
  assert.equal(first.pagination.currentPage, 1);
  assert.equal(first.pagination.totalPages, 3);
  assert.equal(first.pagination.next.page, 2);
  assert.equal(first.pagination.next.url, `/dytt/search?wd=${encodeURIComponent(keyword)}&page=2`);
  assert.equal(service.ownsSearchPageUrl(first.pagination.next.url), true);
  assert.equal(second.results.length, 24);
  assert.equal(second.results[0].title, "演员影片第2页-1");
  assert.equal(second.pagination.currentPage, 2);
  assert.equal(second.pagination.totalPages, 3);
  assert.equal(second.pagination.previous.page, 1);
  assert.equal(second.pagination.next.page, 3);
  assert.equal(second.pagination.pages.find((page) => page.current).url, "");
  assert.deepEqual(cachedSecond, second);
  assert.equal(requests.length, 8);

  const publicUrls = requests.filter((url) => new URL(url).origin === "https://dyttzyw.com");
  assert.equal(publicUrls.length, 2);
  assert.equal(new URL(publicUrls[0]).pathname, "/index.php/vod/search.html");
  assert.equal(new URL(publicUrls[0]).searchParams.get("wd"), keyword);
  assert.equal(
    decodeURIComponent(new URL(publicUrls[1]).pathname),
    `/index.php/vod/search/page/2/wd/${keyword}.html`,
  );
  // 批次是并发发出的，到达顺序不再有保证；这里只校验分批方案本身
  // （每批不超过 20）和总批次数，不把执行顺序写成契约。
  const detailBatchSizes = requests
    .filter((url) => new URL(url).searchParams.get("ac") === "detail")
    .map((url) => new URL(url).searchParams.get("ids").split(",").length);
  assert.deepEqual([...detailBatchSizes].sort((a, b) => b - a), [20, 20, 4, 4]);
  assert.ok(detailBatchSizes.every((size) => size <= 20), "单批不得超过 20 个 id");
});

test("DYTT 详情批次并发执行，不串行叠加位移延迟", async () => {
  let inFlight = 0;
  let peakInFlight = 0;
  // 屏障：三个批次都到齐才一起放行。串行实现永远凑不齐，超时后 peakInFlight
  // 停在 1，断言失败；并发实现立刻放行，不会白等满宽限期。
  let releaseBarrier;
  const barrier = new Promise((resolve) => { releaseBarrier = resolve; });
  const service = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.origin === "https://dyttzyw.com") {
      // 上限 50 条 => 20+20+10 共 3 个详情批次，正好等于并发上限。
      const anchors = Array.from({ length: 50 }, (_, index) => `
        <a href="/index.php/vod/detail/id/${90000 + index}.html">
          <div class="group-hover:text-blue-500">并发影片${index + 1}</div>
        </a>
      `).join("");
      return { body: `${anchors}<div>共50条数据,当前1/1页</div>`, finalUrl: url };
    }

    if (requestUrl.searchParams.get("ac") === "detail") {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      if (inFlight === 3) {
        releaseBarrier();
      }
      // 最多等 200ms 兜底，避免串行实现把测试挂死。
      await Promise.race([barrier, new Promise((resolve) => setTimeout(resolve, 200))]);
      const ids = requestUrl.searchParams.get("ids").split(",").map(Number);
      inFlight -= 1;
      return detailResponse(url, ids.map((vodId) => ({ vod_id: vodId, vod_name: `影片${vodId}` })));
    }
    return emptyListResponse(url);
  });

  const page = await service.search("并发演员");
  assert.equal(page.results.length, 50);
  assert.equal(peakInFlight, 3, "三个详情批次必须同时在飞");
});

test("DYTT 公开搜索失败降级为无结果，不拖垮整个片源", async () => {
  let publicRequests = 0;
  const warnings = [];
  const service = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.origin === "https://dyttzyw.com") {
      publicRequests += 1;
      throw new Error("公开站拒绝请求");
    }
    return {
      body: JSON.stringify({ code: 1, page: 1, pagecount: 1, total: 0, list: [] }),
      finalUrl: url,
    };
  }, {
    logger: { warn: (message) => warnings.push(message) },
  });

  // 公开站只是补充索引：它挂了这一页仍然是「查无结果」。若让异常冒出去，
  // vod-source-manager 会把整个片源判为失败，单源部署直接变成全站故障。
  const first = await service.search("演员甲");
  assert.equal(first.results.length, 0);
  assert.equal(first.pagination.currentPage, 1);
  assert.match(warnings[0], /公开搜索失败，已按无结果处理/);

  // 降级产生的空结果不能进 searchCache：同一个词再搜必须重新尝试公开站，
  // 否则公开站恢复后用户还要继续看满一个 TTL 的空列表。
  const second = await service.search("演员甲");
  assert.equal(second.results.length, 0);
  assert.equal(publicRequests, 2);
});

test("DYTT 公开演员搜索失败不会缓存空结果，恢复后相同演员词可重试", async () => {
  let publicRequests = 0;
  let publicSearchAvailable = false;
  const service = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.origin === "https://dyttzyw.com") {
      publicRequests += 1;
      if (!publicSearchAvailable) {
        throw new Error("公开站临时失败");
      }
      return {
        body: `
          <a href="/index.php/vod/detail/id/83819.html">
            <div class="group-hover:text-blue-500">炎亚纶演员命中</div>
          </a>
          <div>共1条数据,当前1/1页</div>
        `,
        finalUrl: url,
      };
    }
    if (requestUrl.searchParams.get("ac") === "detail") {
      return {
        body: JSON.stringify({
          code: 1,
          list: [{ vod_id: 83819, vod_name: "炎亚纶演员命中", vod_actor: "炎亚纶" }],
        }),
        finalUrl: url,
      };
    }
    return {
      body: JSON.stringify({ code: 1, page: 1, pagecount: 1, total: 0, list: [] }),
      finalUrl: url,
    };
  });

  const degraded = await service.search("炎亚纶");
  assert.equal(degraded.results.length, 0);
  publicSearchAvailable = true;
  const recovered = await service.search("炎亚纶");

  assert.equal(publicRequests, 2);
  assert.equal(recovered.results.length, 1);
  assert.equal(recovered.results[0].actors, "炎亚纶");
});

test("DYTT 公开站标题标记变化时逐级降级解析，并在全部失败时告警", async () => {
  // 二级：主标记 group-hover:text-blue-500 消失，退回英文名 div。
  const secondaryWarnings = [];
  const secondary = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.origin === "https://dyttzyw.com") {
      return {
        body: `
          <a href="/index.php/vod/detail/id/1.html" class="group">
            <div class="text-sm text-gray-500 overflow-hidden text-ellipsis">Some English Title</div>
          </a>
          <div>共1条数据,当前1/1页</div>
        `,
        finalUrl: url,
      };
    }
    return requestUrl.searchParams.get("ac") === "detail"
      ? detailResponse(url, [{ vod_id: 1, vod_name: "退回英文名" }])
      : emptyListResponse(url);
  }, { logger: { warn: (message) => secondaryWarnings.push(message) } });

  const secondaryPage = await secondary.search("任意演员");
  assert.equal(secondaryPage.results.length, 1);
  assert.equal(secondaryPage.results[0].title, "退回英文名");
  assert.equal(secondaryWarnings.length, 0, "降级成功不应告警");

  // 三级：两个 class 标记都没有，退回锚文本里的第一个短文本块。
  // 官网真实结构里评分块排在剧名之前，必须跳过，否则会把 "8.4" 当成剧名。
  const tertiary = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.origin === "https://dyttzyw.com") {
      return {
        body: `
          <a href="/index.php/vod/detail/id/2.html" class="group">
            <img src="https://img.example/x.webp" alt="">
            <svg><path d="M0 0"/></svg>
            <p class="whatever">8.4</p>
            <span>纯文本标题</span>
          </a>
          <div>共1条数据,当前1/1页</div>
        `,
        finalUrl: url,
      };
    }
    return requestUrl.searchParams.get("ac") === "detail"
      ? detailResponse(url, [{ vod_id: 2, vod_name: "纯文本标题" }])
      : emptyListResponse(url);
  });

  const tertiaryPage = await tertiary.search("任意演员");
  assert.equal(tertiaryPage.results[0].title, "纯文本标题");

  // 全部失败：返回空结果，但必须告警，否则官网改版会表现为「搜不到任何东西」。
  const brokenWarnings = [];
  const broken = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.origin === "https://dyttzyw.com") {
      return {
        body: `
          <a href="/index.php/vod/detail/id/3.html"><img src="https://img.example/y.webp" alt=""></a>
          <div>共1条数据,当前1/1页</div>
        `,
        finalUrl: url,
      };
    }
    return requestUrl.searchParams.get("ac") === "detail"
      ? detailResponse(url, [{ vod_id: 3, vod_name: "不应出现" }])
      : emptyListResponse(url);
  }, { logger: { warn: (message) => brokenWarnings.push(message) } });

  const brokenPage = await broken.search("任意演员");
  assert.equal(brokenPage.results.length, 0);
  assert.ok(
    brokenWarnings.some((message) => /无法解析标题/.test(message)),
    `应告警标题解析失败，实际：${JSON.stringify(brokenWarnings)}`,
  );
});

test("DYTT 搜索映射结果并生成内部分页链接，不过滤 type_id=34", async () => {
  const requests = [];
  const service = createService(async (url, options) => {
    requests.push({ url, options });
    const requestUrl = new URL(url);
    const page = Number(requestUrl.searchParams.get("pg") || 1);
    if (requestUrl.searchParams.get("ac") === "detail") {
      return {
        body: JSON.stringify({
          code: 1,
          list: [
            {
              vod_id: 34,
              vod_name: "测试影片",
              vod_pic: "https://img.example/movie.webp",
              vod_actor: "演员甲,演员乙",
              vod_blurb: "影片剧情简介",
              type_name: "伦理片",
              vod_play_from: "dyttm3u8",
              vod_play_url: "正片$https://media.example/movie.m3u8",
            },
            {
              vod_id: 35,
              vod_name: "测试剧集",
              vod_pic: "https://img.example/show.webp",
              vod_actor: "演员丙",
              vod_content: "<p>剧集剧情简介</p>",
              type_name: "国产剧",
            },
          ],
        }),
        finalUrl: url,
      };
    }
    return {
      body: JSON.stringify({
        code: 1,
        page,
        pagecount: 3,
        total: 2,
        list: [
          {
            vod_id: 34,
            vod_name: "测试影片",
            type_id: 34,
            type_name: "伦理片",
            vod_remarks: "HD",
            vod_play_from: "dytt,dyttm3u8",
          },
          {
            vod_id: 35,
            vod_name: "测试剧集",
            type_id: 13,
            type_name: "国产剧",
            vod_remarks: "更新至第2集",
          },
        ],
      }),
      finalUrl: url,
    };
  });

  const first = await service.search("测试");

  assert.deepEqual(first.results.map((item) => item.title), ["测试影片", "测试剧集"]);
  assert.equal(first.results[0].meta, "伦理片");
  assert.equal(first.results[0].detailUrl, "/dytt/vod/34.html");
  assert.equal(first.results[0].cover, "https://img.example/movie.webp");
  assert.equal(first.results[0].actors, "演员甲,演员乙");
  assert.equal(first.results[0].desc, "影片剧情简介");
  assert.equal(first.results[1].cover, "https://img.example/show.webp");
  assert.equal(first.results[1].desc, "剧集剧情简介");
  assert.equal(first.searchUrl, "/dytt/search?wd=%E6%B5%8B%E8%AF%95&page=1");
  assert.equal(first.pagination.currentPage, 1);
  assert.equal(first.pagination.totalPages, 3);
  assert.equal(first.pagination.next.page, 2);
  assert.equal(first.pagination.next.url, "/dytt/search?wd=%E6%B5%8B%E8%AF%95&page=2");
  assert.equal(service.ownsSearchPageUrl(first.pagination.next.url), true);
  assert.equal(service.ownsSearchPageUrl(`${UPSTREAM_ORIGIN}/dytt/search?wd=x&page=2`), false);

  const searchRequestUrl = new URL(requests[0].url);
  assert.equal(searchRequestUrl.origin + searchRequestUrl.pathname, API_BASE_URL);
  assert.equal(searchRequestUrl.searchParams.get("ac"), "list");
  assert.equal(searchRequestUrl.searchParams.get("wd"), "测试");
  assert.equal(searchRequestUrl.searchParams.get("pg"), "1");
  const detailRequestUrl = new URL(requests[1].url);
  assert.equal(detailRequestUrl.searchParams.get("ac"), "detail");
  assert.equal(detailRequestUrl.searchParams.get("ids"), "34,35");

  const cachedDetail = await service.getDetail("/dytt/vod/34.html");
  assert.equal(cachedDetail.actors, "演员甲,演员乙");
  assert.equal(requests.length, 2);

  await service.search("测试", { page: 2, pageUrl: first.pagination.next.url });
  assert.equal(new URL(requests[2].url).searchParams.get("pg"), "2");
});

test("DYTT 搜索详情补全失败时保留列表字段", async () => {
  let detailRequests = 0;
  const service = createService(async (url) => {
    const requestUrl = new URL(url);
    if (requestUrl.searchParams.get("ac") === "detail") {
      detailRequests += 1;
      throw new Error("详情接口暂时不可用");
    }
    return {
      body: JSON.stringify({
        code: 1,
        page: 1,
        pagecount: 1,
        list: [{
          vod_id: 88,
          vod_name: "保底结果",
          vod_pic: "https://img.example/list.webp",
          vod_actor: "列表演员",
          vod_blurb: "列表简介",
        }],
      }),
      finalUrl: url,
    };
  });

  const result = await service.search("保底");

  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].cover, "https://img.example/list.webp");
  assert.equal(result.results[0].actors, "列表演员");
  assert.equal(result.results[0].desc, "列表简介");
  assert.equal(detailRequests, 1);
});

test("DYTT 搜索拒绝伪造的分页链接", async () => {
  let requested = false;
  const service = createService(async () => {
    requested = true;
    throw new Error("不应发起请求");
  });

  await assert.rejects(
    service.search("测试", {
      page: 2,
      pageUrl: "/dytt/search?wd=%E5%85%B6%E4%BB%96&page=2",
    }),
    /关键词不匹配/,
  );
  await assert.rejects(
    service.search("测试", {
      page: 2,
      pageUrl: `${UPSTREAM_ORIGIN}/dytt/search?wd=%E6%B5%8B%E8%AF%95&page=2`,
    }),
    /只允许/,
  );
  await assert.rejects(
    service.search("测试", {
      page: 2,
      pageUrl: "https://evil.example/dytt/search?wd=%E6%B5%8B%E8%AF%95&page=2",
    }),
    /只允许/,
  );
  assert.equal(requested, false);
});

test("DYTT 详情解析多播放源并默认优先 M3U8 直播", async () => {
  const requests = [];
  const service = createService(async (url) => {
    requests.push(url);
    return {
      body: JSON.stringify({
        code: 1,
        page: 1,
        pagecount: 1,
        total: 1,
        list: [{
          vod_id: 83819,
          vod_name: "《测试剧》",
          vod_pic: "https://img.example/cover.webp",
          vod_actor: "演员甲,演员乙",
          vod_blurb: "剧情简介",
          vod_play_from: "dytt$$$dyttm3u8",
          vod_play_url:
            "第1集$https://share.example/episode-1#坏链接$javascript:alert(1)" +
            "$$$第1集$https://media.example/1/index.m3u8#第2集$https://media.example/2/index.m3u8?token=a%24b",
        }],
      }),
      finalUrl: url,
    };
  });
  const detailUrl = "/dytt/vod/83819.html";

  const detail = await service.getDetail(detailUrl);
  const imported = await service.importSource(detailUrl, "", "《列表页剧名》");
  const cloud = await service.importSource(detailUrl, "dytt");

  assert.equal(requests.length, 1);
  assert.equal(detail.dramaName, "测试剧");
  assert.deepEqual(detail.sources.map((source) => source.sourceId), ["dyttm3u8", "dytt"]);
  assert.deepEqual(detail.sources.map((source) => source.count), [2, 1]);
  assert.equal(imported.dramaName, "列表页剧名");
  assert.equal(imported.sourceId, "dyttm3u8");
  assert.deepEqual(imported.episodes[0], {
    number: 1,
    title: "第1集",
    mediaUrl: "https://media.example/1/index.m3u8",
    url: "https://media.example/1/index.m3u8",
    resolved: true,
  });
  assert.equal(imported.episodes[1].url, "https://media.example/2/index.m3u8?token=a%24b");
  assert.equal(cloud.sourceId, "dytt");
  assert.equal(cloud.episodes[0].mediaUrl, "");
  assert.equal(cloud.episodes[0].url, "https://share.example/episode-1");
  assert.equal(service.ownsDetailUrl(detailUrl), true);
  assert.equal(service.ownsDetailUrl(`${UPSTREAM_ORIGIN}${detailUrl}`), false);
  assert.equal(service.ownsDetailUrl("/other/vod/83819.html"), false);
});

test("DYTT 详情必须精确匹配 vod_id，并拒绝无效响应和跨域重定向", async () => {
  const detailUrl = "/dytt/vod/83819.html";
  const wrongId = createService(async (url) => ({
    body: JSON.stringify({ code: 1, list: [{ vod_id: 1, vod_name: "其他影片" }] }),
    finalUrl: url,
  }));
  const invalidJson = createService(async (url) => ({ body: "<html>error</html>", finalUrl: url }));
  const redirected = createService(async () => ({
    body: JSON.stringify({ code: 1, list: [] }),
    finalUrl: "https://evil.example/api.php",
  }));

  await assert.rejects(wrongId.getDetail(detailUrl), /没有找到/);
  await assert.rejects(invalidJson.getDetail(detailUrl), /无效 JSON/);
  await assert.rejects(redirected.getDetail(detailUrl), /重定向/);
  await assert.rejects(wrongId.getDetail("https://evil.example/dytt/vod/83819.html"), /只允许/);
  await assert.rejects(wrongId.getDetail(`${detailUrl}?source=other`), /只允许/);
});

test("DYTT 集号解析不会把综艺日期、年份或分辨率误识别为集数", async () => {
  const varietyItems = [
    "20260905回顾篇$https://media.example/v1.m3u8",
    "20261001先导片上$https://media.example/v2.m3u8",
    "20261010上$https://media.example/v3.m3u8",
    "20261017二指禅$https://media.example/v4.m3u8",
    "2026-10-18 特别花絮$https://media.example/v5.m3u8",
    "第20261019期$https://media.example/v6.m3u8",
    "1080P中字$https://media.example/v7.m3u8",
    "4K超清$https://media.example/v8.m3u8",
  ].join("#");

  const dramaItems = [
    "第01集$https://media.example/d1.m3u8",
    "EP12$https://media.example/d2.m3u8",
    "S01E08$https://media.example/d3.m3u8",
    "24完结$https://media.example/d4.m3u8",
    "2026-10-10 第2期$https://media.example/d5.m3u8",
    "09$https://media.example/d6.m3u8",
  ].join("#");

  const service = createService(async (url) => ({
    body: JSON.stringify({
      code: 1,
      list: [{
        vod_id: 9527,
        vod_name: "现在就出发第4季",
        vod_play_from: "variety_m3u8$$$drama_m3u8",
        vod_play_url: `${varietyItems}$$$${dramaItems}`,
      }],
    }),
    finalUrl: url,
  }));

  const detail = await service.getDetail("/dytt/vod/9527.html");
  const variety = detail.sources.find((source) => source.sourceId === "variety_m3u8");
  const drama = detail.sources.find((source) => source.sourceId === "drama_m3u8");

  assert.deepEqual(
    variety.episodes.map((episode) => episode.number),
    [1, 2, 3, 4, 5, 6, 7, 8],
    "综艺日期、分辨率等标题必须回退到顺序编号，不得解析出 20261010 或 1080",
  );
  assert.deepEqual(
    drama.episodes.map((episode) => episode.number),
    [1, 12, 8, 24, 2, 9],
    "常规剧集的显式集号、EP/S01E 与纯数字标题仍需准确提取",
  );
});
