# Étiquettes BASICS 31341-00

La liste Contacts propose une sélection pour impression indépendante de la suppression. Les identifiants sont conservés dans sessionStorage, par espace utilisateur, pendant la session de l’onglet. Les filtres et pages n’effacent pas cette sélection. Les noms et adresses ne sont pas stockés dans sessionStorage. La préparation et la génération relisent les données autorisées côté serveur ; aucune requête d’écriture ni aucun service postal externe n’est utilisé.

Depuis une fiche, « Imprimer l’adresse » prépare un seul exemplaire. La fenêtre affiche uniquement l’adresse principale, les exemplaires, le tri, une grille de départ et un aperçu paginé. Aucune adresse historique n’est admissible, même sur demande explicite : le serveur renvoie une erreur de validation. Une principale absente, incomplète ou multiple doit être corrigée dans la fiche, ou le contact exclu de l’impression. Le retour depuis une fiche ouverte par la préparation restaure la sélection et rouvre la fenêtre ; les options de préparation reviennent à leurs valeurs initiales.

## Conjoints — remplacement de la section 11

Une relation `contact_relationships` de type `spouse`, active, et une adresse `shared_address` officiellement confirmée produisent une seule étiquette avec les deux vrais noms, même si un seul conjoint est sélectionné, uniquement si cette adresse correspond encore aux deux principales actuelles. Sinon, une nouvelle décision est nécessaire entre les principales actuelles. Deux personnes sans relation active ne sont jamais regroupées par adresse, nom ou dossier. Le regroupement précède les exemplaires et la répartition sur les feuilles.

Sans adresse commune officielle, les adresses principales normalisées sont comparées, appartement compris. Si elles concordent, la confirmation est obligatoire. Sinon, l’utilisateur choisit l’adresse principale du premier contact, celle du deuxième, deux étiquettes distinctes, ou l’exclusion du couple. « Imprimer séparément » inclut les deux conjoints accessibles, même quand un seul était sélectionné. Aucun de ces choix ne change le CRM. Les noms longs passent sur des lignes distinctes sans troncature ; une adresse trop volumineuse bloque la génération.

L’aperçu affiche les destinataires finaux, le statut « Conjoints regroupés », le nombre de contacts sélectionnés, de couples regroupés, d’étiquettes et de feuilles. Une confirmation d’adresse devient caduque dès que les noms, adresses ou la relation changent.

## Validation serveur et confidentialité

`POST /api/contacts/postal-labels` accepte uniquement des identifiants et options, jamais des noms/adresses ou lignes PDF fournis par le navigateur. Les actions `prepare` et `generate` sont en lecture seule. Une identité individuelle et un client Supabase isolé par requête sont obligatoires ; aucun repli vers la clé service-role. Les politiques RLS existantes filtrent contacts, conjoints et historiques. Un conjoint inaccessible n’est ni révélé ni incorporé à une étiquette commune. Les réponses utilisent `private, no-store`.

La génération recharge les données, reconstruit les destinataires et compare leur empreinte SHA-256 à l’aperçu. Une modification entraîne un refus et une nouvelle préparation. Les confirmations de grandes sélections sont aussi vérifiées côté serveur. Les contacts absents et interdits ont le même message public. Une table de relations absente permet uniquement des étiquettes individuelles avec avertissement ; les erreurs de permission ou de réseau bloquent la préparation. Aucune migration n’est nécessaire : le mécanisme Conjoint existe déjà en production.

## Validation et limites

Les adresses absentes, incomplètes, invalides, trop longues ou contenant un caractère non pris en charge bloquent la génération jusqu’à correction ou exclusion. La validation est structurelle, pas une vérification de livrabilité. Un pays absent n’est considéré canadien que si la province et le code postal concordent avec la structure canadienne. Les adresses étrangères conservent leur pays et leur code postal ; les règles propres à chaque pays ne sont pas certifiées.

Sans adresse marquée principale dans l’historique, le choix est demandé. Le repli historique vers les champs du contact ne s’applique qu’en l’absence d’historique. Liberation Sans est intégrée au PDF sous licence SIL Open Font License (licence dans public/fonts/LICENSE_LIBERATION) et conserve les caractères français et apostrophes ; les caractères non couverts sont signalés sans substitution silencieuse. Taille minimale : 9 points. Limite : 1 500 étiquettes, 30 exemplaires maximum par contact ; confirmation explicite à partir de 200 contacts ou étiquettes.

## Format et contrôle papier

PDF Letter 612 × 792 points. Étiquettes 189 × 72 points, origine gauche 13,5, haut 36, pas horizontal 198, pas vertical 72. Lecture gauche à droite puis haut en bas. Marge intérieure de texte : 8 points. Aperçu et PDF utilisent le même calcul de retours à la ligne. Le PDF final ne dessine aucun cadre ni numéro de page. La préférence PDF PrintScaling=None demande la taille réelle ; le réglage 100 % reste à vérifier dans le lecteur. La même police libre sert à l’aperçu et au PDF, sans appel à un service externe.

Le mode Test d’alignement utilise exclusivement des données synthétiques, avec 30 cadres et numéros. Imprimer sur papier ordinaire : Lettre, taille réelle 100 %, sans ajustement. Superposer au support BASICS à contre-jour ; vérifier les cases 1, 3, 28 et 30. Les écarts de chargement varient selon l’imprimante et le bac : aucune tolérance universelle n’est présumée. Vérifier que les écarts restent dans la marge intérieure de 8 points (2,82 mm), sans atteindre les découpes. Un écart progressif indique généralement une mise à l’échelle ; un décalage constant indique un problème d’entraînement ou de positionnement du papier. Aucune impression physique n’est lancée par les tests.

## Vérifications

Tests automatisés : 1/30/31/75 contacts, position 20, copies, limites, absence de déduplication par résidence, adresse principale, appartement, code postal, accents, caractères non couverts, débordement et dimensions PDF. Tests supplémentaires : un/deux conjoints sélectionnés, pages et courtiers distincts, adresses et unités différentes, conjoint sans adresse, relation inactive, permissions, confirmations périmées, 100 contacts → 90 destinataires, couples aux positions 30/31, PDF multipage et interaction de la fenêtre. La suite utilise uniquement des données synthétiques et une base PGlite locale pour les tests de relations existants.

TypeScript : `node node_modules/typescript/bin/tsc --noEmit --incremental false`. Tests : `node node_modules/vitest/vitest.mjs run --config vitest.config.ts --configLoader native`.

Les PDF synthétiques ont été rendus avec Poppler et inspectés visuellement : grille complète, PDF sans cadres et départ à 20. Le contrôle sur une imprimante réelle reste à effectuer avant utilisation sur autocollants.

La compilation complète depuis la copie isolée de main a réussi avec `node node_modules/vite/bin/vite.js build --config vite.vercel.config.ts --configLoader native`. Le moteur PDF de l’aperçu est chargé à la demande. Voir le rapport de livraison pour les preuves de production.

Référence : [Postes Canada — Adresses municipales](https://www.canadapost-postescanada.ca/cpc/en/support/articles/addressing-guidelines/civic-address.page).

Le cahier initial était tronqué au début de la section 24. Le complément Conjoint reçu ensuite remplace explicitement la section 11 et ajoute les exigences de validation serveur et de livraison.
