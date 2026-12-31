import type { SupportedLocale } from '@snow-bam/shared';

export interface HelpTopic {
  id: string;
  routeHint: string;
  title: Record<SupportedLocale, string>;
  summary: Record<SupportedLocale, string>;
  steps: Record<SupportedLocale, string[]>;
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'catalog',
    routeHint: '/',
    title: {
      en: 'Application Catalog & ServiceNow Filters',
      fr: 'Catalogue applicatif & filtres ServiceNow',
      es: 'Catálogo de aplicaciones y filtros ServiceNow',
      de: 'Anwendungskatalog & ServiceNow-Filter',
    },
    summary: {
      en: 'Filter Business Applications by ServiceNow custom domain (u_it_domain), criticality (u_business_criticality), operational status, owner, support group, and live Centreon health.',
      fr: 'Filtrez les Business Applications par domaine ServiceNow (u_it_domain), criticité (u_business_criticality), statut opérationnel, responsable, groupe support et santé Centreon.',
      es: 'Filtre aplicaciones por dominio (u_it_domain), criticidad (u_business_criticality), estado operativo, propietario, grupo y salud.',
      de: 'Filtern Sie Anwendungen nach Domäne (u_it_domain), Kritikalität (u_business_criticality), Betriebsstatus, Owner, Supportgruppe und Zustand.',
    },
    steps: {
      en: [
        'Use the top filter bar to narrow down Business Applications visible to your RBAC scope.',
        'Click "Open in ServiceNow" on any card to open the CMDB record in a new tab.',
        'Click an application card to drill down to its Environments (Business Services).',
      ],
      fr: [
        'Utilisez la barre de filtres pour cibler les applications visibles selon vos droits RBAC.',
        'Cliquez sur « Ouvrir dans ServiceNow » pour ouvrir la fiche CMDB dans un nouvel onglet.',
        'Cliquez sur une application pour explorer ses environnements (Business Services).',
      ],
      es: [
        'Use la barra de filtros para acotar las aplicaciones visibles según sus permisos RBAC.',
        'Pulse «Abrir en ServiceNow» para ver la ficha CMDB en una nueva pestaña.',
        'Haga clic en una aplicación para explorar sus entornos.',
      ],
      de: [
        'Nutzen Sie die Filterleiste, um Anwendungen innerhalb Ihres RBAC-Bereichs einzugrenzen.',
        'Klicken Sie auf „In ServiceNow öffnen“, um den CMDB-Eintrag in einem neuen Tab anzuzeigen.',
        'Öffnen Sie eine Anwendung, um zu ihren Umgebungen zu wechseln.',
      ],
    },
  },
  {
    id: 'app-detail',
    routeHint: '/applications',
    title: {
      en: 'Business App Drill-Down & Data Interfaces',
      fr: 'Drill-down applicatif & Data Interfaces',
      es: 'Detalle de aplicación e interfaces de datos',
      de: 'Anwendungs-Details & Data Interfaces',
    },
    summary: {
      en: 'View every environment with its aggregated health roll-up. Data Interfaces are hidden by default because they are not monitored in Centreon, and can be toggled on demand.',
      fr: 'Visualisez chaque environnement et sa santé agrégée. Les Data Interfaces sont masquées par défaut car non supervisées dans Centreon et affichables à la demande.',
      es: 'Vea cada entorno y su salud agregada. Las Data Interfaces se ocultan por defecto al no monitorizarse en Centreon.',
      de: 'Sehen Sie jede Umgebung mit aggregiertem Status. Data Interfaces sind standardmäßig ausgeblendet, da sie nicht in Centreon überwacht werden.',
    },
    steps: {
      en: [
        'Select any environment card to open its interactive architecture canvas.',
        'Click "Show Data Interfaces" to inspect inbound/outbound CMDB data flows.',
        'Click "Sync CMDB" to pull fresh relations from ServiceNow on demand.',
      ],
      fr: [
        'Cliquez sur un environnement pour ouvrir son schéma interactif.',
        'Cliquez sur « Afficher les Data Interfaces » pour consulter les flux CMDB entrants/sortants.',
        'Cliquez sur « Synchroniser CMDB » pour rafraîchir les relations depuis ServiceNow.',
      ],
      es: [
        'Seleccione un entorno para abrir su diagrama interactivo.',
        'Pulse «Mostrar Data Interfaces» para inspeccionar flujos CMDB.',
        'Pulse «Sincronizar CMDB» para actualizar las relaciones.',
      ],
      de: [
        'Wählen Sie eine Umgebung aus, um das Architekturdiagramm zu öffnen.',
        'Klicken Sie auf „Data Interfaces anzeigen“, um CMDB-Datenflüsse zu sehen.',
        'Nutzen Sie „CMDB synchronisieren“ für eine sofortige Aktualisierung.',
      ],
    },
  },
  {
    id: 'canvas',
    routeHint: '/environments',
    title: {
      en: 'Architecture Canvas, Icons, Annotations & HA Pools',
      fr: 'Canvas d’architecture, icônes, annotations & Pools HA',
      es: 'Lienzo de arquitectura, iconos, anotaciones y grupos HA',
      de: 'Architektur-Canvas, Symbole, Notizen & HA-Pools',
    },
    summary: {
      en: 'Model infrastructure components, customize vendor icons, add third-party CMDB CIs or external systems, draw notes/zones, export PNG/SVG, and group redundant frontends into HA pools.',
      fr: 'Modélisez vos composants, personnalisez les icônes, ajoutez des CIs tiers ou externes, créez des notes/zones, exportez en PNG/SVG et regroupez vos frontaux en Pools HA.',
      es: 'Modele componentes, personalice iconos, añada CIs externos, agregue notas/zonas, exporte PNG/SVG y agrupe nodos en pools HA.',
      de: 'Modellieren Sie Komponenten, passen Sie Symbole an, fügen Sie Drittanbieter-CIs/externe Systeme, Notizen/Zonen hinzu und gruppieren Sie redundante Knoten in HA-Pools.',
    },
    steps: {
      en: [
        'Click "Refresh Centreon Live" to pull real-time health for all displayed hosts/services.',
        'Use "Auto Layout" to organize components by dependency, in a compact grid, or in lanes by role. Notes and zones stay in place; save to keep the new layout.',
        'Click any component to open the Inspector Drawer (icon picker, impact mode, HA pool, Centreon binding, ServiceNow & Centreon deep links).',
        'Click any HA Pool derived from CMDB LB Pools to edit its settings (name, Min Healthy threshold, color, size) or remove it until the next Reset.',
        'Click "Save Changes" to persist layout, groups, notes, and zones in PostgreSQL.',
      ],
      fr: [
        'Cliquez sur « Rafraîchir Centreon Live » pour actualiser en direct les objets affichés.',
        'Choisissez une disposition automatique : hiérarchie par dépendances, grille compacte ou couloirs par rôle. Les notes et zones restent en place ; enregistrez pour conserver la nouvelle disposition.',
        'Cliquez sur un composant pour ouvrir l’inspecteur (icône, impact, pool HA, liaison Centreon, liens directs).',
        'Cliquez sur un Pool HA issu des LB Pools CMDB pour modifier ses paramètres (nom, seuil Min Sain, couleur, taille) ou le supprimer jusqu’au prochain Reset.',
        'Cliquez sur « Enregistrer » pour sauvegarder dans PostgreSQL.',
      ],
      es: [
        'Use «Actualizar Centreon en vivo» para refrescar el estado real de los nodos visibles.',
        'Elija una disposición automática: jerarquía de dependencias, cuadrícula compacta o carriles por función. Las notas y las zonas no se mueven; guarde para conservar la disposición.',
        'Haga clic en un nodo para abrir el inspector (icono, impacto, pool HA, vinculación Centreon).',
        'Haga clic en un grupo HA derivado de los LB Pools de la CMDB para editar sus ajustes (nombre, umbral Min Healthy, color, tamaño) o eliminarlo hasta el siguiente reinicio.',
        'Guarde los cambios en PostgreSQL.',
      ],
      de: [
        'Klicken Sie auf „Centreon live aktualisieren“, um den Echtzeitstatus anzuzeigen.',
        'Wählen Sie ein Auto-Layout: Abhängigkeitshierarchie, kompaktes Raster oder Spalten nach Rolle. Notizen und Zonen bleiben an ihrer Position; speichern Sie das neue Layout.',
        'Wählen Sie eine Komponente für den Inspektor (Symbol, Auswirkung, HA-Pool, Centreon-Zuordnung).',
        'Klicken Sie auf einen aus den CMDB-LB-Pools abgeleiteten HA-Pool, um dessen Einstellungen (Name, Min.-Gesund-Schwelle, Farbe, Größe) zu bearbeiten oder ihn bis zum nächsten Reset zu entfernen.',
        'Speichern Sie alle Änderungen in PostgreSQL.',
      ],
    },
  },
  {
    id: 'downtime',
    routeHint: '/downtime',
    title: {
      en: 'Centreon 26.10 Downtimes & Approved CHG Workflow',
      fr: 'Downtimes Centreon 26.10 & workflow CHG approuvé',
      es: 'Downtimes Centreon 26.10 y flujo CHG aprobado',
      de: 'Centreon 26.10 Downtimes & CHG-Workflow',
    },
    summary: {
      en: 'Schedule maintenance windows across an entire modeled environment using an approved ServiceNow CHG. Users without edit access (including Team Viewers or Global Readers) see a mandatory App Owner coordination safeguard.',
      fr: 'Planifiez une maintenance sur tout un environnement modélisé via un CHG approuvé. Sans droit d’édition (ex. Team Viewer / Global Reader), une modale garde-fou exige la confirmation de coordination avec l’App Owner.',
      es: 'Programe mantenimientos mediante un CHG aprobado. Si no tiene permisos de edición, un modal exige confirmar la coordinación con el App Owner.',
      de: 'Planen Sie Wartungen über einen genehmigten CHG. Ohne Bearbeitungsrechte fordert ein Sicherheitsdialog die Bestätigung der Abstimmung mit dem App Owner.',
    },
    steps: {
      en: [
        'Pick the target modeled environment and enter an approved CHG number (e.g. CHG0012345 in Mock mode).',
        'Review targets: direct CMDB components are checked by default; shared/network/third-party CIs are unchecked by default.',
        'If prompted by the safeguard modal, verify the resolved IT Owner and confirm coordination before applying downtime.',
      ],
      fr: [
        'Sélectionnez l’environnement cible et saisissez un numéro CHG approuvé (ex. CHG0012345 en mode Mock).',
        'Vérifiez les cibles : les CIs CMDB directs sont cochés par défaut ; les composants tiers/réseau partagés sont décochés.',
        'Si la modale garde-fou apparaît, vérifiez l’IT Owner affiché et confirmez la coordination avant de valider.',
      ],
      es: [
        'Elija el entorno y valide un número CHG aprobado (ej. CHG0012345 en modo Mock).',
        'Revise los objetivos: CIs directos marcados por defecto; compartidos desmarcados.',
        'Confirme el modal de coordinación con el propietario antes de aplicar.',
      ],
      de: [
        'Wählen Sie die Umgebung und prüfen Sie eine genehmigte CHG-Nummer (z. B. CHG0012345 im Mock-Modus).',
        'Prüfen Sie die Ziele: direkte CMDB-CIs sind vorausgewählt; geteilte/Netzwerk-CIs sind abgewählt.',
        'Bestätigen Sie ggf. im Dialog die Abstimmung mit dem App Owner.',
      ],
    },
  },
  {
    id: 'governance',
    routeHint: '/governance',
    title: {
      en: 'Domains, Teams, Multi-Membership & 8-Role RBAC',
      fr: 'Domaines, Équipes, multi-appartenances & RBAC 8 rôles',
      es: 'Dominios, equipos, membresías múltiples y RBAC',
      de: 'Domänen, Teams, Mehrfachmitgliedschaft & RBAC',
    },
    summary: {
      en: 'Users can belong to multiple Domains and multiple Teams with orthogonal roles: Global Admin/Editor/Reader, Domain Manager/Viewer, and strictly isolated Team Manager/Editor/Viewer.',
      fr: 'Un utilisateur peut appartenir à plusieurs Domaines et plusieurs Équipes : Global Admin/Editor/Reader, Domain Manager/Viewer et Team Manager/Editor/Viewer (isolés à leurs équipes).',
      es: 'Los usuarios pueden pertenecer a varios dominios y equipos con 8 roles ortogonales y pre-registro por correo.',
      de: 'Benutzer können mehreren Domänen und Teams angehören mit 8 orthogonalen Rollen und E-Mail-Vorabregistrierung.',
    },
    steps: {
      en: [
        'Pre-provision colleagues by email before their first Entra ID SSO login; roles activate automatically on sign-in.',
        'Global Editors and Domain Managers can assign Business Apps to Domains and Teams.',
        'Use Domain Viewer to grant cross-team read visibility across an entire domain.',
      ],
      fr: [
        'Ajoutez des collègues via leur email avant leur 1re connexion Entra ID ; leurs rôles s’activent automatiquement.',
        'Les Global Editors et Domain Managers peuvent affecter les applications aux Domaines et Équipes.',
        'Utilisez Domain Viewer pour donner une lecture transversale sur tout un domaine.',
      ],
      es: [
        'Pre-registre colegas por correo antes de su primer acceso Entra ID.',
        'Los Global Editors y Domain Managers asignan aplicaciones a dominios y equipos.',
        'Use Domain Viewer para otorgar lectura transversal en todo un dominio.',
      ],
      de: [
        'Laden Sie Kollegen per E-Mail vor dem ersten Entra-ID-Login ein.',
        'Global Editors und Domain Manager weisen Apps Domänen und Teams zu.',
        'Verwenden Sie Domain Viewer für domänenweiten Lesezugriff.',
      ],
    },
  },
  {
    id: 'admin',
    routeHint: '/admin',
    title: {
      en: 'Global Admin Configuration & Encrypted Secrets',
      fr: 'Administration globale & secrets chiffrés',
      es: 'Configuración global y secretos cifrados',
      de: 'Globale Einstellungen & verschlüsselte Geheimnisse',
    },
    summary: {
      en: 'Configure ServiceNow, Centreon 26.10, Entra OIDC, Connector Mode, and Change Notification policies (master disable, IT Owner field/level, recipient toggles, SMTP, M365 Graph API, Webhook).',
      fr: 'Configurez ServiceNow, Centreon 26.10, Entra OIDC, le mode Mock/Live et les notifications sur changement (désactivation globale, champ/niveau IT Owner, destinataires, SMTP, Graph API M365, Webhook).',
      es: 'Configure ServiceNow, Centreon 26.10, Entra OIDC y notificaciones (SMTP, Graph API M365, Webhook).',
      de: 'Konfigurieren Sie ServiceNow, Centreon 26.10, Entra OIDC und Benachrichtigungen (SMTP, Graph API M365, Webhook).',
    },
    steps: {
      en: [
        'All secrets are encrypted with AES-256-GCM in PostgreSQL and never returned in plaintext.',
        'Use the "Test Connection" button after updating ServiceNow, Centreon, or Entra OIDC settings.',
        'Disable the break-glass local admin only after OIDC is enabled and at least one Entra user holds GLOBAL_ADMIN.',
      ],
      fr: [
        'Tous les secrets sont chiffrés en AES-256-GCM dans PostgreSQL et ne sont jamais renvoyés en clair.',
        'Utilisez « Tester la connexion » après chaque modification.',
        'Désactivez l’admin local uniquement lorsqu’Entra OIDC est actif et qu’au moins un GLOBAL_ADMIN Entra existe.',
      ],
      es: [
        'Todos los secretos se cifran con AES-256-GCM en PostgreSQL.',
        'Use «Probar conexión» tras actualizar la configuración.',
        'Desactive el admin local solo cuando exista un GLOBAL_ADMIN por Entra OIDC.',
      ],
      de: [
        'Alle Geheimnisse sind mit AES-256-GCM in PostgreSQL verschlüsselt.',
        'Nutzen Sie „Verbindung testen“ nach Änderungen.',
        'Deaktivieren Sie den lokalen Notfall-Admin erst, wenn ein Entra-GLOBAL_ADMIN existiert.',
      ],
    },
  },
];
