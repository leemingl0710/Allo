/**
 * Next 15.5에 든 React(19.2 canary)의 버그 하나를 고친다. npm install 뒤에 자동으로 돈다.
 *
 * 화면을 그리는 도중에 기다리던 데이터가 도착하면 React가 그 알림(ping)을 버릴 때가 있다. 그러면 서버 액션이나
 * router.replace의 결과를 다 받고도 다른 상태가 바뀔 때까지 화면이 그대로다 (#47, https://github.com/react/react/issues/37805).
 * 버리지 않고 workInProgressRootPingedLanes에 적어 두면 그리기가 끝난 뒤 다시 그린다.
 *
 * React 고친 판이 든 Next로 올리면 이 파일과 package.json의 postinstall에서 지운다.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const cjs = new URL("node_modules/next/dist/compiled/react-dom/cjs/", root);

const FILES = [
  {
    name: "react-dom-client.production.js",
    from: /\? 0 === \(executionContext & 2\) && prepareFreshStack\(root, 0\)(\s+): \(workInProgressRootPingedLanes \|= pingedLanes\)/,
    to: "? 0 === (executionContext & 2)$1? prepareFreshStack(root, 0)$1: (workInProgressRootPingedLanes |= pingedLanes)$1: (workInProgressRootPingedLanes |= pingedLanes)",
    done: /\? 0 === \(executionContext & 2\)\s+\? prepareFreshStack\(root, 0\)\s+: \(workInProgressRootPingedLanes/,
  },
  {
    name: "react-dom-client.development.js",
    from: /\? \(executionContext & RenderContext\) === NoContext &&\s+prepareFreshStack\(root, 0\)(\s+): \(workInProgressRootPingedLanes \|= pingedLanes\)/,
    to: "? (executionContext & RenderContext) === NoContext$1? prepareFreshStack(root, 0)$1: (workInProgressRootPingedLanes |= pingedLanes)$1: (workInProgressRootPingedLanes |= pingedLanes)",
    done: /\? \(executionContext & RenderContext\) === NoContext\s+\? prepareFreshStack\(root, 0\)\s+: \(workInProgressRootPingedLanes/,
  },
];

let changed = false;
for (const { name, from, to, done } of FILES) {
  const file = new URL(name, cjs);
  const source = readFileSync(file, "utf8");
  if (done.test(source)) continue;
  if (!from.test(source)) {
    console.error(`${name}에서 고칠 곳을 찾지 못했습니다. Next 버전이 바뀌었다면 scripts/patch-next-react.mjs가 아직 필요한지 확인하세요 (#47).`);
    process.exit(1);
  }
  writeFileSync(file, source.replace(from, to));
  changed = true;
}
if (changed) {
  // webpack은 node_modules가 바뀌지 않는다고 보고 캐시를 다시 쓴다. 지우지 않으면 고치기 전 React가 빌드에 남는다.
  rmSync(fileURLToPath(new URL(".next/cache/webpack", root)), { recursive: true, force: true });
  console.log("Next에 든 React를 고쳤습니다 (#47).");
}
