import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "页面未找到",
};

export default function NotFound() {
  return (
    <main id="main-content" className="resilience-page">
      <div className="resilience-card">
        <span className="resilience-code">404</span>
        <h1>页面未找到 · Page Not Found</h1>
        <p>
          你访问的链接可能已移动、删除，或者拼写有误。你可以直接回到 TorchCode 工作台继续练习。
        </p>
        <div className="resilience-actions">
          <Link href="/" className="button button-primary">
            返回总览
          </Link>
          <Link href="/problems" className="button">
            浏览题库
          </Link>
        </div>
      </div>
    </main>
  );
}
