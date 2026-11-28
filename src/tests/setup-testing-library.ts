/**
 * 全量测试的默认等待窗口。
 *
 * 一套 234 个文件的套件按 CPU 核数并发跑，其中几个文件会动态加载很重的模块
 * （sonner、Mermaid、KaTeX、编辑器 node view）。Testing Library 给 `findBy*`
 * 与 `waitFor` 的默认上限是 1000ms，量的是「机器没在干别的」；在满载的机器上，
 * 光是第一次转换就要几秒，于是断言等不到元素，报出来的却是用例失败。
 *
 * 这个超时是「活性检查」，不是性能断言——真正卡死的用例仍然会失败，只是从 1s
 * 变成 5s。默认值在 `vitest.node.config.ts` 里已经放宽了 hookTimeout 与
 * testTimeout，缺少的就是这一项。
 */
import { configure } from "@testing-library/dom";

configure({ asyncUtilTimeout: 5_000 });
