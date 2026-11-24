import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth-server";
import { LoginForm } from "./login-form";
import "./login.css";

export const metadata = { title: "TorchCode · Sign in" };

export default async function LoginPage() {
  const account = await currentAccount();
  if (!process.env.TORCHCODE_AUTH_ORIGIN || account) redirect("/problems");
  return <LoginForm />;
}
