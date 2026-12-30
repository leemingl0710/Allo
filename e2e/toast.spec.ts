import { expect, test, type Page } from "@playwright/test";
import { go, signup, uid } from "./helpers";

/**
 * 토스트 왼쪽 여백의 한 점을 찍어, 화면에 실제로 그려진 색이 토스트의 바탕색인지 본다.
 * toBeVisible은 창 뒤에 가려진 토스트도 보인다고 하고, 창이 열린 동안 창 바깥은 inert라 elementFromPoint에도 잡히지 않는다.
 */
async function paintedOnTop(page: Page, text: string) {
  const toast = page.getByRole("status").filter({ hasText: text }).last();
  await toast.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = (await toast.boundingBox())!;
  const png = await page.screenshot({ clip: { x: Math.round(box.x + 5), y: Math.round(box.y + box.height / 2), width: 1, height: 1 } });
  return toast.evaluate(async (el, src) => {
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
    const pixel = () => [...ctx.getImageData(0, 0, 1, 1).data];
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const want = pixel();
    const img = new Image();
    img.src = src;
    await img.decode();
    ctx.drawImage(img, 0, 0);
    const got = pixel();
    return want.every((v, i) => Math.abs(v - got[i]) <= 4);
  }, `data:image/png;base64,${png.toString("base64")}`);
}

for (const [label, size] of [["모바일", { width: 390, height: 844 }], ["데스크톱", { width: 1280, height: 800 }]] as const)
  test(`창이 열려 있어도 토스트가 창 위에 보인다 (${label})`, async ({ page }) => {
    await page.setViewportSize(size);
    const id = uid();
    await signup(page, `토스트${id}`, `ts${id}@e2e.test`);
    await go(page, "/today");
    const register = page.getByRole("button", { name: "일정 등록" });
    await register.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("제목").fill(`일정${id}`);
    await dialog.getByLabel("종일").check();
    await dialog.getByRole("textbox", { name: "시작" }).fill("2027-01-10");
    await dialog.getByRole("textbox", { name: "종료일" }).fill("2027-01-05");
    const save = dialog.getByRole("button", { name: "추가", exact: true });
    await save.click();

    // 서버가 저장을 거절하면 창은 그대로 열려 있고, 까닭이 창 위에 보인다
    const rejected = page.getByRole("status").filter({ hasText: "종료가 시작보다 빠를 수 없습니다." });
    await expect(rejected).toBeInViewport({ ratio: 1 });
    await expect(dialog).toBeVisible();
    expect(await paintedOnTop(page, "종료가 시작보다 빠를 수 없습니다.")).toBe(true);
    // 고쳐서 다시 저장할 수 있게 저장 버튼은 가리지 않는다
    const [t, s] = [(await rejected.boundingBox())!, (await save.boundingBox())!];
    expect(t.x < s.x + s.width && s.x < t.x + t.width && t.y < s.y + s.height && s.y < t.y + t.height).toBe(false);

    // 창 배경 위에 뜬 토스트를 눌러도 창이 닫혀 적은 내용이 사라지지 않는다
    await page.mouse.click(t.x + t.width / 2, t.y + t.height / 2);
    await expect(dialog.getByLabel("제목")).toHaveValue(`일정${id}`);
    await expect(dialog).toHaveAttribute("open");

    // 토스트가 떠 있는 동안 창을 새로 열어도 가려지지 않는다
    await dialog.getByRole("textbox", { name: "종료일" }).fill("2027-01-12");
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "추가했습니다." })).toBeVisible();
    await expect(dialog).toBeHidden();
    await register.click();
    await expect(dialog).toBeVisible();
    expect(await paintedOnTop(page, "추가했습니다.")).toBe(true);
  });
