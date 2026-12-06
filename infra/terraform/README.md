# Infraestructura de Nexo

Terraform gestiona Firebase y el sitio dedicado `nexo-sites-mov-dev19`, pero no gestiona el rol personalizado `projects/mov-dev19/roles/nexoHostingPublisher` ni su asignación a `nexo-api@mov-dev19.iam.gserviceaccount.com`. Ambos se crearon con `gcloud` y se conservan fuera del estado de Terraform. No deben importarse ni eliminarse al aplicar. El rol contiene `firebasehosting.sites.get` y `firebasehosting.sites.update`; el desplegador no necesita administrar el IAM de Firebase.

Producción utiliza `nexo_enable_public_release = true` como flag global, con IAP obligatorio. El sitio solo admite un release live a la vez. Activar el flag no publica nada: cada publicación, retirada o restauración requiere una aprobación del titular en Atención.

La identidad que despliega Cloud Run no necesita leer Firebase Hosting. Cuando no tenga ese permiso, revisa el plan completo contra el estado sin refrescar y limita el plan con refresco a los servicios de Cloud Run antes de aplicar. No apliques un plan sin refresco.
