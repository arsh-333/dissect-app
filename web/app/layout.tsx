import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Dissect",
  description: "Analyze whether a YouTube audience actually agrees with a creator.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
