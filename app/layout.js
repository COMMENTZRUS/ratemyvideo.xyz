import "./globals.css";
import { AppProviders } from "@/components/AppProviders";

export const metadata = {
  title: "RateMyVideo.xyz",
  description: "Paid video feedback marketplace — upload, request reviewers, collect critiques.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
