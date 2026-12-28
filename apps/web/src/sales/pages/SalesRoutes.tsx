import { lazy } from "react";
import { Navigate, Route, Routes } from "react-router";
import { salesPath } from "../compat/paths";
import { AiOrdersPage } from "./AiOrdersPage";
import { DeliveriesPage } from "./DeliveriesPage";
import { InvoicePage } from "./InvoicePage";
import { PaymentsPage } from "./PaymentsPage";
import { SalesLayout, SalesScreen } from "./SalesLayout";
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
        <Route
          index
          element={
            <SalesScreen path="">
              <SalesOverviewPage />
            </SalesScreen>
          }
        />
        <Route
          path="businesses"
          element={
            <SalesScreen path="businesses">
              <BusinessesPage />
            </SalesScreen>
          }
        />
        <Route
          path="businesses/:id"
          element={
            <SalesScreen path="businesses">
              <BusinessPage />
            </SalesScreen>
          }
        />
        <Route
          path="orders"
          element={
            <SalesScreen path="orders">
              <OrdersPage />
            </SalesScreen>
          }
        />
        <Route
          path="orders/:id"
          element={
            <SalesScreen path="orders">
              <OrderPage />
            </SalesScreen>
          }
        />
        <Route
          path="orders/:id/invoice"
          element={
            <SalesScreen path="orders">
              <InvoicePage />
            </SalesScreen>
          }
        />
        <Route
          path="payments"
          element={
            <SalesScreen path="payments">
              <PaymentsPage />
            </SalesScreen>
          }
        />
        <Route
          path="ai-orders"
          element={
            <SalesScreen path="ai-orders">
              <AiOrdersPage />
            </SalesScreen>
          }
        />
        <Route
          path="stock"
          element={
            <SalesScreen path="stock">
              <StockPage />
            </SalesScreen>
          }
        />
        <Route
          path="deliveries"
          element={
            <SalesScreen path="deliveries">
              <DeliveriesPage />
            </SalesScreen>
          }
        />
        <Route
          path="board"
          element={
            <SalesScreen path="board">
              <BoardPage />
            </SalesScreen>
          }
        />
        <Route
          path="products"
          element={
            <SalesScreen path="products">
              <ProductsPage />
            </SalesScreen>
          }
        />
        <Route
          path="map/:engine?"
          element={
            <SalesScreen path="map">
              <MapPage />
            </SalesScreen>
          }
        />
        <Route
          path="imports"
          element={
            <SalesScreen path="imports">
              <ImportsPage />
            </SalesScreen>
          }
        />
        <Route
          path="settings"
          element={
            <SalesScreen path="settings">
              <SalesSettingsPage />
            </SalesScreen>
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
