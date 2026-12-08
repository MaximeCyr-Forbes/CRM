# Relations conjoint — V1

Une relation canonique réunit deux UUID sans fusion ni association immobilière implicite. Une table privée de membres, avec `contact_id` comme clé primaire, interdit plusieurs conjoints actifs quelle que soit la colonne du couple. Les commandes verrouillent les contacts dans l'ordre des UUID, puis la relation. Les versions de la relation et des deux contacts protègent les changements d'adresse.

## Adresses

Le JSON `shared_address` de la relation identifie une résidence explicitement confirmée. La projection transactionnelle réutilise `save_contact_addresses` pour les deux fiches. Les anciennes adresses, leur identité et les résidences secondaires restent conservées. La comparaison normalisée inclut l'appartement. Aucun choix de résidence ou de portée de modification n'est présélectionné.

Un changement ordinaire externe incompatible invalide le marqueur commun sans propager la modification. Les éditeurs de la fiche attendent la lecture du lien et figent leur brouillon et leurs versions. Un changement concurrent renvoie un conflit explicite.

## Permissions et historique

Les tables publiques n'accordent que SELECT au rôle authentifié, sous RLS et contrôle des deux contacts. Les écritures passent par une fonction interne dans `crm_auth`, avec identité vérifiée et contrôle des courtiers. Le wrapper public est SECURITY INVOKER. Les routes exigent session, UUID valides et même origine. Aucun token Google n'est utilisé.

Un journal conserve les états avant/après et l'acteur. La suppression d'un contact termine la relation et conserve l'audit. Une fusion transfère le lien dans sa transaction existante ; une collision de conjoints annule intégralement cette fusion. Les dossiers communs sont dérivés des associations réelles, jamais de l'adresse ou du couple.

## Validation

- PostgreSQL isolé PGlite : migration réelle, fonctions d'adresses et de fusion existantes, contraintes, RLS, conflits, rollback, suppression et conservation des historiques.
- Interface → route HTTP réelle → service → fonction SQL réelle, sur deux contacts synthétiques sans accès réseau externe : création, réciprocité, partage avec appartement, rechargement, dissociation.
- Tests des confirmations, erreurs, double clic, Escape, focus et brouillons d'édition.
- Les requêtes concurrentes sont soumises ensemble au moteur isolé ; celui-ci les sérialise. La contrainte unique constitue la garantie PostgreSQL interconnexions ; aucun essai de charge multi-session n'est effectué en Production.
- QA Production en lecture et sélection/annulation uniquement. Aucune création de couple, modification d'adresse ou suppression de vrai client pour tester.

## Livraison du 8 décembre 2026

Backup : `pre-contact-spouse-relationships-v1-2026-12-08`, SHA `7a53fb9b008ad13df381fba8d4394ab8b22bed21` (GitHub et Production concordants).

Suite complète avant déploiement : 4 253 réussis, 0 échec, 7 ignorés. TypeScript réussi. Script lint présent mais ESLint absent des dépendances. Build Windows empêché par EBADF dans la génération Vinext des types de routes ; le résultat du build Vercel doit être vérifié séparément.

La migration est exclusivement additive et ne crée aucune relation initiale. Aucun courriel, appel OpenAI, événement Google ou service payant n'est nécessaire.

Migration appliquée par Supabase sous la version `20261208144605` ; le fichier local porte cette version. L'historique Supabase reste intact.

Build Vercel réussi (47 s), déploiement `399e083` Ready. QA réel : lecture du lien HTTP 200 sur deux fiches, recherche nom/téléphone/courriel, sélection, annulation et Escape, navigation, F5, largeurs 390/393/414/430/1280/1440/1512 px sans débordement. Les écritures restent exclusivement testées dans l'environnement isolé. Aucune relation ni événement d'audit en Production après QA ; empreintes des données métier avant/après identiques.

Console sans erreur et aucun journal runtime error/fatal pendant le QA. Une requête vers `assistant-forbes-B_mv6oVF.js` retourne 404, y compris dans un nouvel onglet ; l'Assistant s'ouvre néanmoins correctement sans envoyer de question. Cette anomalie de chargement n'est pas corrigée dans la mission relation conjoint.

Les sept tests ignorés concernent des régressions OACIQ nécessitant des PDF privés ou un moteur de référence externe non fournis à cette exécution.
