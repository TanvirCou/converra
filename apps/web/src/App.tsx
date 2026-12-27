import { lazy, type ReactNode, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { Toaster } from "sonner";
import {
  AnalyticsConsent,
  AnalyticsRouteTracker,
} from "./components/analytics";
import {
  LegacyWorkspaceRedirect,
  ProtectedRoute,
  WorkspaceRouteGuard,
} from "./components/auth";
import { ProtectedAppLayout } from "./components/layout/ProtectedAppLayout";
import { KeyboardShortcutsModal } from "./components/settings";
import { PageSkeleton, type PageSkeletonVariant } from "./components/ui";

const LoginPage = lazy(() =>
  import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })),
);
const WorkspaceChooserPage = lazy(() =>
  import("./pages/WorkspaceChooserPage").then((m) => ({
    default: m.WorkspaceChooserPage,
  })),
);
const SiteLayout = lazy(() =>
  import("./site/SiteLayout").then((m) => ({ default: m.SiteLayout })),
);
const HomePage = lazy(() =>
  import("./site/pages/HomePage").then((m) => ({ default: m.HomePage })),
);
const FeaturesPage = lazy(() =>
  import("./site/pages/FeaturesPage").then((m) => ({
    default: m.FeaturesPage,
  })),
);
const PricingPage = lazy(() =>
  import("./site/pages/InfoPages").then((m) => ({ default: m.PricingPage })),
);
const AboutPage = lazy(() =>
  import("./site/pages/InfoPages").then((m) => ({ default: m.AboutPage })),
);
const FaqPage = lazy(() =>
  import("./site/pages/InfoPages").then((m) => ({ default: m.FaqPage })),
);
const NotFoundPage = lazy(() =>
  import("./site/pages/InfoPages").then((m) => ({ default: m.NotFoundPage })),
);
const ContactPage = lazy(() =>
  import("./site/pages/ContactPage").then((m) => ({ default: m.ContactPage })),
);
const LegalPage = lazy(() =>
  import("./site/pages/LegalPage").then((m) => ({ default: m.LegalPage })),
);
const RegisterPage = lazy(() =>
  import("./pages/RegisterPage").then((m) => ({ default: m.RegisterPage })),
);
const PaymentResultPage = lazy(() =>
  import("./pages/PaymentResultPage").then((m) => ({
    default: m.PaymentResultPage,
  })),
);
const ForgotPasswordPage = lazy(() =>
  import("./pages/ForgotPasswordPage").then((m) => ({
    default: m.ForgotPasswordPage,
  })),
);
const ResetPasswordPage = lazy(() =>
  import("./pages/ResetPasswordPage").then((m) => ({
    default: m.ResetPasswordPage,
  })),
);
const VerifyEmailPage = lazy(() =>
  import("./pages/VerifyEmailPage").then((m) => ({
    default: m.VerifyEmailPage,
  })),
);
const CompanySetupPage = lazy(() =>
  import("./pages/CompanySetupPage").then((m) => ({
    default: m.CompanySetupPage,
  })),
);
const MetaOAuthCallbackPage = lazy(() =>
  import("./pages/MetaOAuthCallbackPage").then((m) => ({
    default: m.MetaOAuthCallbackPage,
  })),
);
const OAuthConsentPage = lazy(() =>
  import("./pages/OAuthConsentPage").then((m) => ({
    default: m.OAuthConsentPage,
  })),
);
const ChatPage = lazy(() =>
  import("./pages/ChatPage").then((m) => ({ default: m.ChatPage })),
);
const TeamPage = lazy(() =>
  import("./pages/TeamPage").then((m) => ({ default: m.TeamPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const AuditPage = lazy(() =>
  import("./pages/AuditPage").then((m) => ({ default: m.AuditPage })),
);
const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const BroadcastsPage = lazy(() =>
  import("./pages/BroadcastsPage").then((m) => ({ default: m.BroadcastsPage })),
);
const NotificationsPage = lazy(() =>
  import("./pages/NotificationsPage").then((m) => ({
    default: m.NotificationsPage,
  })),
);
const BillingPage = lazy(() =>
  import("./pages/BillingPage").then((m) => ({ default: m.BillingPage })),
);
const PlatformAdminPage = lazy(() =>
  import("./pages/admin/PlatformAdminPage").then((m) => ({
    default: m.PlatformAdminPage,
  })),
);
const SalesRoutes = lazy(() =>
  import("./sales/pages/SalesRoutes").then((m) => ({
    default: m.SalesRoutes,
  })),
);
const RiderPage = lazy(() =>
  import("./pages/RiderPage").then((m) => ({ default: m.RiderPage })),
);
const AcceptInvitationPage = lazy(() =>
  import("./pages/AcceptInvitationPage").then((m) => ({
    default: m.AcceptInvitationPage,
  })),
);

function AuthFallback() {
  return (
    <div className="grid min-h-dvh place-items-center brand-canvas">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-brand-700/20 border-t-brand-600" />
    </div>
  );
}

function LazyPage({
  children,
  variant = "default",
}: {
  children: ReactNode;
  variant?: PageSkeletonVariant;
}) {
  return (
    <Suspense
      fallback={
        variant === "auth" ? (
          <AuthFallback />
        ) : (
          <PageSkeleton variant={variant} />
        )
      }
    >
      {children}
    </Suspense>
  );
}

function App() {
  return (
    <>
      <Routes>
        <Route
          element={
            <LazyPage variant="auth">
              <SiteLayout />
            </LazyPage>
          }
        >
          <Route index element={<HomePage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/faq" element={<FaqPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/privacy" element={<LegalPage kind="privacy" />} />
          <Route path="/terms" element={<LegalPage kind="terms" />} />
          <Route path="/refunds" element={<LegalPage kind="refunds" />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/rider/:companyId"
          element={
            <LazyPage variant="auth">
              <RiderPage />
            </LazyPage>
          }
        />
        <Route
          path="/register"
          element={
            <LazyPage variant="auth">
              <RegisterPage />
            </LazyPage>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <LazyPage variant="auth">
              <ForgotPasswordPage />
            </LazyPage>
          }
        />
        <Route
          path="/reset-password"
          element={
            <LazyPage variant="auth">
              <ResetPasswordPage />
            </LazyPage>
          }
        />
        <Route
          path="/verify-email"
          element={
            <LazyPage variant="auth">
              <VerifyEmailPage />
            </LazyPage>
          }
        />

        <Route
          path="/company-setup"
          element={
            <ProtectedRoute workspaceMode="setup">
              <LazyPage variant="auth">
                <CompanySetupPage />
              </LazyPage>
            </ProtectedRoute>
          }
        />
        <Route
          path="/oauth/consent"
          element={
            <ProtectedRoute workspaceMode="chooser">
              <LazyPage>
                <OAuthConsentPage />
              </LazyPage>
            </ProtectedRoute>
          }
        />
        <Route
          path="/oauth/meta/callback"
          element={
            <ProtectedRoute workspaceMode="chooser">
              <LazyPage>
                <MetaOAuthCallbackPage />
              </LazyPage>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/:section?"
          element={
            <ProtectedRoute workspaceMode="chooser">
              <LazyPage>
                <PlatformAdminPage />
              </LazyPage>
            </ProtectedRoute>
          }
        />
        <Route
          path="/workspaces"
          element={
            <ProtectedRoute workspaceMode="chooser">
              <WorkspaceChooserPage />
            </ProtectedRoute>
          }
        />

        <Route
          element={
            <ProtectedRoute>
              <WorkspaceRouteGuard />
            </ProtectedRoute>
          }
        >
          <Route path="/w/:workspaceId" element={<ProtectedAppLayout />}>
            <Route
              path="chat"
              element={
                <LazyPage variant="chat">
                  <ChatPage />
                </LazyPage>
              }
            />
            <Route
              path="chat/:contactId"
              element={
                <LazyPage variant="chat">
                  <ChatPage />
                </LazyPage>
              }
            />
            <Route
              path="team"
              element={
                <ProtectedRoute
                  requiredAnyPermission={["can_manage_team", "can_invite"]}
                >
                  <LazyPage variant="team">
                    <TeamPage />
                  </LazyPage>
                </ProtectedRoute>
              }
            />
            <Route
              path="settings/:section?"
              element={
                <LazyPage variant="settings">
                  <SettingsPage />
                </LazyPage>
              }
            />
            <Route
              path="audit"
              element={
                <ProtectedRoute requiredPermission="can_view_audit">
                  <LazyPage>
                    <AuditPage />
                  </LazyPage>
                </ProtectedRoute>
              }
            />
            <Route
              path="dashboard"
              element={
                <ProtectedRoute requiredPermission="can_view_dashboard">
                  <LazyPage variant="dashboard">
                    <DashboardPage />
                  </LazyPage>
                </ProtectedRoute>
              }
            />
            <Route
              path="broadcasts"
              element={
                <ProtectedRoute requiredPermission="can_send_bulk_messages">
                  <LazyPage>
                    <BroadcastsPage />
                  </LazyPage>
                </ProtectedRoute>
              }
            />
            <Route
              path="broadcasts/:jobId"
              element={
                <ProtectedRoute requiredPermission="can_send_bulk_messages">
                  <LazyPage>
                    <BroadcastsPage />
                  </LazyPage>
                </ProtectedRoute>
              }
            />
            <Route
              path="notifications"
              element={
                <LazyPage>
                  <NotificationsPage />
                </LazyPage>
              }
            />
            <Route
              path="sales/*"
              element={
                <ProtectedRoute requiredPermission="can_view_sales">
                  <LazyPage>
                    <SalesRoutes />
                  </LazyPage>
                </ProtectedRoute>
              }
            />
            <Route
              path="billing"
              element={
                <LazyPage>
                  <BillingPage />
                </LazyPage>
              }
            />
            <Route
              path="billing/payment/:invoice"
              element={
                <LazyPage>
                  <PaymentResultPage />
                </LazyPage>
              }
            />
            <Route
              path="inbox-appearance"
              element={<Navigate to="settings/inbox-appearance" replace />}
            />
            <Route index element={<Navigate to="chat" replace />} />
            <Route path="*" element={<Navigate to="chat" replace />} />
          </Route>
        </Route>

        {[
          "/chat",
          "/chat/:contactId",
          "/settings",
          "/settings/:section",
          "/dashboard",
          "/broadcasts",
          "/team",
          "/audit",
          "/notifications",
          "/inbox-appearance",
        ].map((path) => (
          <Route
            key={path}
            path={path}
            element={
              <ProtectedRoute>
                <LegacyWorkspaceRedirect />
              </ProtectedRoute>
            }
          />
        ))}

        <Route
          path="/invite/:token"
          element={
            <LazyPage>
              <AcceptInvitationPage />
            </LazyPage>
          }
        />
      </Routes>
      <AnalyticsRouteTracker />
      <AnalyticsConsent />
      <KeyboardShortcutsModal />
      <Toaster position="top-right" richColors />
    </>
  );
}

export default App;
