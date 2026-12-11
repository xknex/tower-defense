import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tower Defense",
  description:
    "A classic tower defense game built with Next.js, React and the HTML5 Canvas API.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}