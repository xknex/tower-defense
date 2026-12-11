import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tower Defense",
  description: "Classic tower defense — Next.js + HTML5 Canvas, procedural Web Audio.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}