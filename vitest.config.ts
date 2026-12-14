import { defineConfig } from "vitest/config";

// 有几个测试要把整段营业、抛甩、坐凳流程完整跑一遍（单个 1–4 s）。
// 机器忙或 CI 慢的时候 5 s 的默认超时太紧，统一放宽，测试内容不变。
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
