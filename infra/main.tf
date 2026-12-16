terraform {
  required_version = ">= 1.5"

  required_providers {
    dokploy = {
      source  = "vanillauys/dokploy"
      version = "~> 1.13"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
    hostinger = {
      source  = "hostinger/hostinger"
      version = "~> 0.1.23"
    }
  }
}

locals {
  app_port      = 8812
  database_name = "amigosecreto"
  database_user = "amigosecreto"
}

provider "dokploy" {
  endpoint = var.dokploy_endpoint
}

provider "hostinger" {}

resource "hostinger_dns_record" "app" {
  for_each = var.subdomains

  zone  = var.dns_zone
  name  = each.value
  type  = "A"
  value = var.server_ip
  ttl   = 300
}

data "dokploy_github_provider" "org" {
  name = var.github_provider_name
}

resource "dokploy_project" "amigo_secreto" {
  name        = "amigo-secreto"
  description = "Hype Secreto - Amigo secreto com E2EE de enderecos"
}

resource "random_password" "database" {
  length  = 32
  special = false
}

resource "dokploy_postgres" "database" {
  name              = "amigo-secreto-db"
  environment_id    = dokploy_project.amigo_secreto.production_environment_id
  database_name     = local.database_name
  database_user     = local.database_user
  database_password = random_password.database.result
  docker_image      = "postgres:18-alpine"
  env               = <<-EOT
    TZ=America/Sao_Paulo
  EOT
}

locals {
  database_url = "postgres://${local.database_user}:${random_password.database.result}@${dokploy_postgres.database.app_name}:5432/${local.database_name}"
}

resource "dokploy_application" "app" {
  name           = "amigo-secreto"
  environment_id = dokploy_project.amigo_secreto.production_environment_id
  auto_deploy    = true

  github = {
    github_id    = data.dokploy_github_provider.org.id
    owner        = var.github_owner
    repository   = var.github_repository
    branch       = var.github_branch
    trigger_type = "push"
  }

  build = {
    type         = "dockerfile"
    dockerfile   = "Dockerfile"
    context_path = "."
  }

  env = <<-EOT
    PORT=${local.app_port}
    NODE_ENV=production
    COOKIE_SECURE=true
    DATABASE_URL=${local.database_url}
    SITE_PASSWORD_HASH=${var.site_password_hash}
    ADMIN_PASSWORD_HASH=${var.admin_password_hash}
  EOT

  depends_on = [dokploy_postgres.database]
}

resource "dokploy_domain" "app" {
  for_each = var.subdomains

  application_id   = dokploy_application.app.id
  host             = "${each.value}.${var.dns_zone}"
  port             = local.app_port
  https            = true
  certificate_type = "letsencrypt"

  depends_on = [hostinger_dns_record.app]
}

# Conta restrita no Dokploy para os participantes auditarem a aplicacao (sem acesso ao Postgres)
resource "random_password" "auditor" {
  length  = 24
  special = false
}

resource "dokploy_user" "auditor" {
  email    = var.auditor_email
  role     = "member"
  password = random_password.auditor.result
}

resource "dokploy_user_permissions" "auditor" {
  user_id                  = dokploy_user.auditor.id
  accessed_projects        = [dokploy_project.amigo_secreto.id]
  accessed_environments    = [dokploy_project.amigo_secreto.production_environment_id]
  accessed_services        = [dokploy_application.app.id]
  can_create_projects      = false
  can_delete_projects      = false
  can_create_environments  = false
  can_delete_environments  = false
  can_create_services      = false
  can_delete_services      = false
  can_access_docker        = false
  can_access_traefik_files = false
  can_access_api           = false
  can_access_ssh_keys      = false
  can_access_git_providers = false
}

output "urls" {
  value = [for subdomain in sort(tolist(var.subdomains)) : "https://${subdomain}.${var.dns_zone}"]
}

output "dokploy_panel" {
  value = var.dokploy_endpoint
}

output "auditor_email" {
  value = dokploy_user.auditor.email
}

output "auditor_password" {
  value     = random_password.auditor.result
  sensitive = true
}
