/** 비밀번호 규칙. 가입 화면(클라이언트)과 서버의 zod 스키마가 함께 쓴다. 화면이 zod를 받지 않도록 여기서는 zod를 가져오지 않는다 */

export const SIGNUP_PASSWORD_MESSAGE = "비밀번호는 문자, 숫자, 특수문자를 포함해 8~20자로 입력하세요.";

/**
 * 새로 정하는 비밀번호(가입 · 변경): 문자·숫자·특수문자를 모두 포함한 8~20자.
 * 한글처럼 한 글자가 3바이트여도 bcrypt가 쓰는 72바이트를 넘지 않는다
 */
export const isSignupPassword = (v: string) => /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z\d\s])\S{8,20}$/.test(v);
