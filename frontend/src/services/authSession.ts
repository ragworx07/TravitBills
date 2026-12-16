export function clearAuthSession() {
  localStorage.removeItem('cido_user');
  localStorage.removeItem('cido_token');
  localStorage.removeItem('billing_erp_ai_search_history');
  localStorage.removeItem('cido_role_permissions_v2');
  localStorage.removeItem('cido_custom_roles_v2');
}
