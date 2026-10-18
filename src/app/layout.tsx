import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "ORBIT AI — Your intelligent shopping companion",
  description:
    "Demo claymorphic interface for an AI shopping assistant. Responses and product details are local placeholders, not live data.",
};

export const viewport: Viewport = {
  themeColor: "#F5F0E6",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`h-full ${jakarta.variable}`}>
      <body className="flex h-full flex-col overflow-hidden bg-canvas font-sans text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
