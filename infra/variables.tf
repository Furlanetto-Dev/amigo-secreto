variable "dokploy_endpoint" {
  description = "Base URL of the Dokploy panel (e.g. https://panel.example.com)."
  type        = string
}

variable "server_ip" {
  description = "Public IPv4 address for the application DNS A records."
  type        = string
}

variable "dns_zone" {
  description = "Root DNS zone managed in Hostinger."
  type        = string
  default     = "furlanetto.me"
}

variable "subdomains" {
  description = "Subdomains routed to the application."
  type        = set(string)
  default     = ["amigosecreto"]
}

variable "github_provider_name" {
  description = "Name of the GitHub integration configured in Dokploy."
  type        = string
}

variable "github_owner" {
  description = "GitHub repository owner or organization."
  type        = string
}

variable "github_repository" {
  description = "GitHub repository name."
  type        = string
  default     = "amigo-secreto"
}

variable "github_branch" {
  description = "Git branch deployed by Dokploy."
  type        = string
  default     = "main"
}

variable "site_password_hash" {
  description = "SHA-256 hex (64 chars) da senha grandona de acesso ao site."
  type        = string
  sensitive   = true
}

variable "admin_password_hash" {
  description = "SHA-256 hex (64 chars) da senha do painel /admin."
  type        = string
  sensitive   = true
}

variable "auditor_email" {
  description = "Email da conta restrita no Dokploy para auditoria dos participantes."
  type        = string
  default     = "auditoria@amigosecreto.furlanetto.me"
}
