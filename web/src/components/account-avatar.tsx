import Image from "next/image";
import { UserRound } from "lucide-react";

export function AccountAvatar({ revision, size }: { revision: string | null; size: number }) {
  return <span className="account-avatar" style={{ width: size, height: size }} aria-hidden="true">
    {revision
      ? <Image src={`/api/auth/profile/avatar/${revision}`} alt="" width={size} height={size} unoptimized />
      : <UserRound size={Math.round(size * 0.5)} />}
  </span>;
}
