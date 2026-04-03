"use client";

interface AccountAvatarProps {
  src?: string | null;
  login: string;
  size?: number;
  className?: string;
}

export default function AccountAvatar({
  src,
  login,
  size = 28,
  className = "",
}: AccountAvatarProps) {
  const initial = login.charAt(0).toUpperCase();

  if (src) {
    return (
      <img
        src={src}
        alt={login}
        width={size}
        height={size}
        className={`rounded-full object-cover shrink-0 bg-[#E5E5EA] ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <div
      className={`rounded-full bg-[#007AFF] text-white font-semibold flex items-center justify-center shrink-0 ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}
    >
      {initial}
    </div>
  );
}