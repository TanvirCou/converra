import { lazy } from "react";
import { Navigate, Route, Routes } from "react-router";
import { ProtectedRoute } from "@/components/auth";
import { salesPath } from "../compat/paths";
import { AiOrdersPage } from "./AiOrdersPage";
import { DeliveriesPage } from "./DeliveriesPage";
import { InvoicePage } from "./InvoicePage";
import { PaymentsPage } from "./PaymentsPage";
import { SalesLayout } from "./SalesLayout";
import {
  BoardPage,
  BusinessesPage,
  BusinessPage,
  MapPage,
  OrderPage,
  OrdersPage,
  ProductsPage,
  SalesOverviewPage,
} from "./SalesPages";
import { StockPage } from "./StockPage";

// The spreadsheet reader is large and only this page needs it.
const ImportsPage = lazy(() =>
  import("./ImportsPage").then((m) => ({ default: m.ImportsPage })),
);
const SalesSettingsPage = lazy(() =>
  import("./SalesSettingsPage").then((m) => ({
    default: m.SalesSettingsPage,
  })),
);

export function SalesRoutes() {
  return (
    <Routes>
      <Route element={<SalesLayout />}>
        <Route index element={<SalesOverviewPage />} />
        <Route path="businesses" element={<BusinessesPage />} />
        <Route path="businesses/:id" element={<BusinessPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="orders/:id" element={<OrderPage />} />
        <Route path="orders/:id/invoice" element={<InvoicePage />} />
        <Route
          path="payments"
          element={
            <ProtectedRoute requiredPermission="can_view_revenue">
              <PaymentsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="ai-orders"
          element={
            <ProtectedRoute requiredPermission="can_manage_orders">
              <AiOrdersPage />
            </ProtectedRoute>
          }
        />
        <Route path="stock" element={<StockPage />} />
        <Route
          path="deliveries"
          element={
            <ProtectedRoute requiredPermission="can_manage_orders">
              <DeliveriesPage />
            </ProtectedRoute>
          }
        />
        <Route path="board" element={<BoardPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="map/:engine?" element={<MapPage />} />
        <Route
          path="imports"
          element={
            <ProtectedRoute requiredPermission="can_import_sales">
              <ImportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="settings"
          element={
            <ProtectedRoute requiredPermission="can_manage_connections">
              <SalesSettingsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="*"
          element={<Navigate to={salesPath("/dashboard")} replace />}
        />
      </Route>
    </Routes>
  );
}
