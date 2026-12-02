package com.belka.duonest.widget;

import androidx.annotation.NonNull;
import com.belka.duonest.DuoLocationWorker;
import com.google.firebase.messaging.RemoteMessage;
import io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService;

/** Handles DuoNest's silent messages before forwarding other pushes to the plugin. */
public class DuoMessagingService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        if ("duo_location_request".equals(remoteMessage.getData().get("action"))) {
            DuoLocationWorker.enqueue(this, remoteMessage.getData(), remoteMessage.getPriority() == RemoteMessage.PRIORITY_HIGH);
            return;
        }
        String widget = remoteMessage.getData().get("widget");
        if ("doodle".equals(widget)) {
            DoodleWidgetSync.handlePush(this, remoteMessage.getData());
            return;
        }
        if ("location".equals(widget)) {
            DoodleWidgetStore.Session session = DoodleWidgetStore.get(this).session();
            if (session != null && !session.profileId.isEmpty() &&
                session.profileId.equals(remoteMessage.getData().get("recipientProfileId"))) {
                PartnerLocationRefreshWorker.enqueue(this);
            }
            return;
        }
        if ("pet".equals(widget)) {
            DoodleWidgetStore.Session session = DoodleWidgetStore.get(this).session();
            if (session != null && session.profileId.equals(remoteMessage.getData().get("recipientProfileId"))) {
                PetWidgetRefreshWorker.enqueue(this);
            }
            return;
        }
        super.onMessageReceived(remoteMessage);
    }
}
