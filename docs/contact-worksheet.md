# Feuille de sélection postale

Le bouton voisin des étiquettes ouvre un parcours indépendant. Les cases d’impression existantes servent au mode Sélectionnés, sans toucher à la sélection de suppression. Le mode Filtrés reprend tous les identifiants du filtre Contacts, avant pagination visuelle. Le mode Tous relit tous les contacts autorisés par le client Supabase de la session, avec pagination stable de 500 lignes. Aucun service-role ni regroupement de conjoints n’est utilisé.

Le serveur résout les principales avec `formatPostalLabel`, après relecture des historiques autorisés. Une adresse incomplète, absente ou ambiguë produit « ADRESSE À VÉRIFIER ». Les adresses historiques ne sont jamais substituées. Les champs non postaux ne sont pas retournés ni imprimés.

La préparation retourne un nombre réel et une empreinte. L’utilisateur confirme le nombre ; la génération relit les données et refuse un ensemble modifié ou un identifiant devenu inaccessible. Les réponses sont privées et non stockables. Aucun PDF n’est enregistré en base ni transmis à un fournisseur externe.

PDF Lettre 612 × 792 points, marges de 28 points, deux colonnes de 269 points séparées de 18 points. Police Liberation Sans intégrée : noms 9 points, adresses 8,5 points. Cases géométriques vides de 8 points. Les blocs entiers passent à la colonne/page suivante ; les longues lignes sont repliées sans troncature. La date utilise America/Toronto. L’aperçu et le téléchargement utilisent exactement le même PDF.

Tests synthétiques : 1/10/30/50/100/300/700 personnes, géométrie, tri, caractères français, adresses principales et invalides, autorisation, changement de données, confirmation et pagination. Aucune impression physique automatique, aucun courriel, aucune migration.
