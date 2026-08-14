"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeDramaName, stripOuterBookTitleMarks } = require("../src/server/utils/html");

test("剧名规范化仅移除完整包裹文本的最外层书名号", () => {
  assert.equal(stripOuterBookTitleMarks("《玛丽外宿中》"), "玛丽外宿中");
  assert.equal(stripOuterBookTitleMarks("《《玛丽外宿中》》"), "《玛丽外宿中》");
  assert.equal(stripOuterBookTitleMarks("玛丽外宿中"), "玛丽外宿中");
  assert.equal(stripOuterBookTitleMarks("《玛丽外宿中》 第二季"), "《玛丽外宿中》 第二季");
});

test("剧名规范化会移除详情页 SEO 后缀并保留嵌套书名号", () => {
  assert.equal(normalizeDramaName("《八仙》电影高清完整版在线观看- 动画片 - 星空影院"), "八仙");
  assert.equal(
    normalizeDramaName("《伊藤润二长篇恐怖漫画《鱼》》动漫片高清完整版在线观看- 动漫片 - 星空影院"),
    "伊藤润二长篇恐怖漫画《鱼》",
  );
  assert.equal(normalizeDramaName("八仙电影高清完整版在线观看- 动画片 - 星空影院"), "八仙");
  assert.equal(normalizeDramaName("《玛丽外宿中》 第二季"), "《玛丽外宿中》 第二季");
  assert.equal(normalizeDramaName("《玛丽外宿中》 电影版"), "《玛丽外宿中》 电影版");
});
