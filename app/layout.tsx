import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Video Transfer",
  description: "Download the available video and audio formats from a YouTube link.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
