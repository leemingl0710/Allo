import { AuthForm } from "../auth-form";

export const metadata = { title: "회원가입 · Allo" };

export default function SignupPage() {
  return <AuthForm mode="signup" />;
}
